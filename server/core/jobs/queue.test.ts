import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CORE_MIGRATIONS } from '../app.ts';
import type { CoreTables } from '../db/database.ts';
import { createDb, type DbHandle } from '../db/port.ts';
import { enqueue, JobWorker, PermanentJobError, type JobHandler } from './queue.ts';

const silent = { child: () => silent, warn: () => undefined, error: () => undefined, info: () => undefined } as never;

describe('job queue', () => {
  let dir: string;
  let handle: DbHandle;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'jobs-test-'));
    handle = createDb({ url: join(dir, 'local.db') });
    await handle.migrate([CORE_MIGRATIONS]);
  });
  afterAll(async () => {
    await handle.close();
    await rm(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await handle.db.deleteFrom('jobs').execute();
  });

  const worker = (
    handlers: Record<string, JobHandler>,
    extra: Partial<ConstructorParameters<typeof JobWorker>[0]> = {},
  ) => new JobWorker({ db: handle.db, handlers, log: silent, backoffMs: () => 0, ...extra });

  const statuses = async () =>
    (await handle.db.selectFrom('jobs').select(['type', 'status', 'attempts']).orderBy('type').execute()).map(
      (job) => `${job.type}:${job.status}:${String(job.attempts)}`,
    );

  it('runs a job with its payload and marks it done', async () => {
    const seen: unknown[] = [];
    await enqueue(handle.db, 'test.echo', { n: 1 });
    expect(
      await worker({
        'test.echo': (payload) => {
          seen.push(payload);
          return Promise.resolve();
        },
      }).drain(),
    ).toBe(1);
    expect(seen).toEqual([{ n: 1 }]);
    expect(await statuses()).toEqual(['test.echo:done:1']);
  });

  it('retries a failing job until max attempts, then keeps it as failed', async () => {
    await enqueue(handle.db, 'test.flaky', {}, { maxAttempts: 3 });
    const w = worker({ 'test.flaky': () => Promise.reject(new Error('down')) });
    await w.drain();
    await w.drain();
    await w.drain();
    expect(await statuses()).toEqual(['test.flaky:failed:3']);
  });

  it('fails a PermanentJobError at once', async () => {
    await enqueue(handle.db, 'test.bad', {}, { maxAttempts: 5 });
    await worker({ 'test.bad': () => Promise.reject(new PermanentJobError('bad payload')) }).drain();
    expect(await statuses()).toEqual(['test.bad:failed:1']);
  });

  it('never gives one job to two workers (SKIP LOCKED)', async () => {
    for (let index = 0; index < 40; index += 1) await enqueue(handle.db, 'test.count', { index });
    const runs: number[] = [];
    const handler: JobHandler = async (payload) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      runs.push((payload as { index: number }).index);
    };
    const totals = await Promise.all(
      [1, 2, 3, 4].map(() => worker({ 'test.count': handler }, { concurrency: 3 }).drain()),
    );
    expect(totals.reduce((a, b) => a + b, 0)).toBe(40);
    expect(runs.toSorted((a, b) => a - b)).toEqual([...Array(40).keys()]);
  });

  it('dedupes while a job with the same key is waiting, not after it finished', async () => {
    await enqueue(handle.db, 'test.once', {}, { dedupeKey: 'k' });
    await enqueue(handle.db, 'test.once', {}, { dedupeKey: 'k' });
    expect(await worker({ 'test.once': () => Promise.resolve() }).drain()).toBe(1);
    await enqueue(handle.db, 'test.once', {}, { dedupeKey: 'k' });
    expect(await worker({ 'test.once': () => Promise.resolve() }).drain()).toBe(1);
  });

  it('waits for a future run_at', async () => {
    await enqueue(handle.db, 'test.later', {}, { runAt: new Date(Date.now() + 60_000) });
    expect(await worker({ 'test.later': () => Promise.resolve() }).drain()).toBe(0);
  });

  it('fails, instead of taking again, a job whose worker vanished during its last attempt', async () => {
    await enqueue(handle.db, 'test.poison', {}, { maxAttempts: 2 });
    await enqueue(handle.db, 'test.orphan', {}, { maxAttempts: 2 });
    // Both were claimed by a worker that died (no heartbeat for 10 minutes): one on its last attempt.
    for (const [type, attempts] of [
      ['test.poison', 2],
      ['test.orphan', 1],
    ] as const) {
      await handle.db
        .updateTable('jobs')
        .set({ status: 'running', attempts, locked_by: 'dead', locked_at: new Date(Date.now() - 600_000) })
        .where('type', '=', type)
        .execute();
    }
    const ran: string[] = [];
    const record: JobHandler = (_payload, context) => {
      ran.push(context.type);
      return Promise.resolve();
    };
    expect(await worker({ 'test.poison': record, 'test.orphan': record }, { visibilityMs: 1000 }).drain()).toBe(1);
    expect(ran).toEqual(['test.orphan']);
    expect(await statuses()).toEqual(['test.orphan:done:2', 'test.poison:failed:2']);
  });

  it('stop() claims nothing more and returns within the grace, not after the backlog', async () => {
    for (let index = 0; index < 20; index += 1) await enqueue(handle.db, 'test.slow', { index });
    let started = 0;
    let first!: () => void;
    const begun = new Promise<void>((resolve) => {
      first = resolve;
    });
    const w = worker(
      {
        'test.slow': async () => {
          started += 1;
          first();
          await new Promise((resolve) => setTimeout(resolve, 50));
        },
      },
      { concurrency: 1, pollMs: 10 },
    );
    w.start();
    await begun;
    const at = Date.now();
    await w.stop(200);
    expect(Date.now() - at).toBeLessThan(500);
    expect(started).toBeLessThanOrEqual(2);
    const pending = await handle.db.selectFrom('jobs').select('id').where('status', '=', 'pending').execute();
    expect(pending.length).toBeGreaterThanOrEqual(18);
  });

  it('stop() aborts a job still running after the grace', async () => {
    await enqueue(handle.db, 'test.hang', {});
    let first!: () => void;
    const begun = new Promise<void>((resolve) => {
      first = resolve;
    });
    let aborted = false;
    const w = worker(
      {
        'test.hang': (_payload, context) =>
          new Promise<void>((_resolve, reject) => {
            first();
            context.signal.addEventListener('abort', () => {
              aborted = true;
              reject(new Error('aborted'));
            });
          }),
      },
      { pollMs: 10 },
    );
    w.start();
    await begun;
    await w.stop(50);
    expect(aborted).toBe(true);
  });

  it('names a job that froze the loop and had already ended when the late tick ran, and logs its time', async () => {
    const warnings: { readonly msg: string; readonly fields: Record<string, unknown> }[] = [];
    const recording = (bindings: Record<string, unknown>): unknown => ({
      child: (more: Record<string, unknown>) => recording({ ...bindings, ...more }),
      warn: (fields: Record<string, unknown>, msg: string) =>
        warnings.push({ msg, fields: { ...bindings, ...fields } }),
      error: () => undefined,
      info: () => undefined,
    });
    await enqueue(handle.db, 'test.block', {});
    const w = worker(
      {
        // Blocks the loop synchronously (a scan on the synchronous driver), then ends before any timer can run.
        'test.block': () => {
          const until = performance.now() + 600;
          while (performance.now() < until);
          return Promise.resolve();
        },
      },
      { pollMs: 10, stallTickMs: 20, stallReportMs: 300, log: recording({}) as never },
    );
    w.start();
    const frozen = () => warnings.find((warning) => warning.msg === 'job worker: the event loop was frozen');
    const deadline = Date.now() + 5000;
    while (frozen() === undefined && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
    await w.stop(100);
    const report = frozen()?.fields;
    expect(report?.['runningJobs']).toEqual([]);
    expect(report?.['jobsInWindow']).toEqual([{ type: 'test.block', ms: expect.any(Number) as number }]);
    const long = warnings.find((warning) => warning.msg === 'job worker: a job ran long')?.fields;
    expect(long?.['jobType']).toBe('test.block');
    expect(long?.['ms']).toBeGreaterThanOrEqual(600);
  });

  it('commits a job only with the transaction that enqueued it (outbox)', async () => {
    await handle.db
      .transaction()
      .execute(async (trx) => {
        await enqueue<CoreTables>(trx, 'test.rolled-back', {});
        throw new Error('abort');
      })
      .catch(() => undefined);
    expect(await statuses()).toEqual([]);
  });
});
