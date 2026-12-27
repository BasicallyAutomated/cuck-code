/**
 * verify-queue, the claim and the checkpoint (A2b.1), against a real database, two workers at once:
 *
 *  - the claim is ONE compare-and-swap: two workers claiming together never take the same run, and every run is
 *    taken exactly once (NEGATIVE CONTROL / MUTANT: a claim that reads a candidate and then writes it, without the
 *    lock or the state check, gives one run to both workers, and its doubled work is caught; the lease still fences
 *    its checkpoints, but not what a run does before one);
 *  - a step's effect commits WITH its checkpoint: a worker that dies after step 1 leaves the run to the next worker,
 *    which resumes at step 2, and the dead worker's late write is refused (its lease is gone). MUTANT: an effect
 *    committed apart from its checkpoint is made twice, and caught.
 */
import { randomUUID } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CoreTables } from '../../core/db/database.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { workQueueDb, type WorkRunRow } from './repo.ts';
import type { RunContext } from './runner.ts';
import { LeaseLost, PgWorkQueue } from './store.ts';
import {
  createEffectsTable,
  doubled,
  effectsOf,
  ownerOf,
  queueHarness,
  recordingExecutor,
  type Owned,
} from './verify-queue.test-support.ts';

/** MUTANT: read the next candidate, then claim it by id, with no row lock and no state check in the write. */
class NaiveClaimQueue extends PgWorkQueue {
  readonly #gate: () => Promise<void>;
  constructor(db: Kysely<CoreTables>, now: () => Date, gate: () => Promise<void>) {
    super(db, now);
    this.#gate = gate;
  }
  override async claim(holder: string, leaseMs: number): Promise<WorkRunRow | null> {
    const next = await this.db
      .selectFrom('work_runs')
      .select('id')
      .where('state', 'in', ['queued', 'resumed'])
      .orderBy('priority', 'desc')
      .orderBy('enqueued_at')
      .limit(1)
      .executeTakeFirst();
    if (next === undefined) return null;
    await this.#gate();
    const row = await this.db
      .updateTable('work_runs')
      .set({ state: 'running', holder, lease_expires_at: new Date(this.now().getTime() + leaseMs) })
      .where('id', '=', next.id)
      .returningAll()
      .executeTakeFirst();
    return row ?? null;
  }
}

/** Both callers wait here until both arrived: the interleaving that a non-atomic claim loses. */
function barrier(parties: number): () => Promise<void> {
  let arrived = 0;
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return () => {
    arrived += 1;
    if (arrived >= parties) open();
    return opened;
  };
}

describe('verify-queue: the claim and the checkpoint (A2b.1)', () => {
  let t: TestServer;
  let a: Owned;
  let db: Kysely<CoreTables>;

  beforeAll(async () => {
    t = await testServer({}, [...LOCAL_MODULES, queueHarness({ options: { concurrency: 0 } })]);
    db = t.handle.db;
    await createEffectsTable(db);
    a = await ownerOf(t, 'claim@example.com');
  });
  afterAll(async () => {
    await t.close();
  });

  const now = () => t.now();

  async function enqueue(queue: PgWorkQueue, count: number): Promise<string[]> {
    const ids: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const runId = randomUUID();
      const row = await queue.enqueue({
        owner: { userId: a.me.userId, orgId: a.orgId },
        projectId: a.projectId,
        work: { kind: 'automation_step', automationRunId: runId, stepId: 'start' },
        ledger: { kind: 'automationRun', projectId: a.projectId, runId },
        budget: { maxCostUsd: null, maxWallMs: null },
      });
      ids.push(row.id);
    }
    return ids;
  }

  async function reset(): Promise<void> {
    await sql`delete from verify_queue_effects`.execute(db);
    await workQueueDb(db).deleteFrom('work_runs').execute();
  }

  const contextOf = (queue: PgWorkQueue, row: WorkRunRow, signal: AbortSignal): RunContext => {
    const lease = { runId: row.id, holder: row.holder ?? '', expiresAt: 0 };
    return {
      row,
      principal: {
        userId: a.me.userId,
        sessionId: 'v',
        email: '',
        displayName: '',
        emailVerified: true,
        reauthAt: now(),
        org: null,
      },
      signal,
      advance: (step, effect) => queue.advance(lease, step, effect),
      setResult: (result) => queue.setResult(lease, result),
    };
  };

  /** Two workers claim together until nothing is left, then each runs what it took (2 steps per run). */
  async function race(left: PgWorkQueue, right: PgWorkQueue): Promise<{ claims: string[] }> {
    const claims: string[] = [];
    const work = async (queue: PgWorkQueue, holder: string) => {
      for (;;) {
        const row = await queue.claim(holder, 60_000);
        if (row === null) return;
        claims.push(row.id);
        // Step 0: the work a run does before its first checkpoint (a model call, a command), which no lease fences.
        await sql`insert into verify_queue_effects (run_id, step, holder) values (${row.id}, 0, ${holder})`.execute(db);
        const signal = new AbortController().signal;
        await recordingExecutor(db, holder, { steps: 2, stepMs: 1 })(contextOf(queue, row, signal)).catch(
          (error: unknown) => {
            if (!(error instanceof LeaseLost)) throw error;
          },
        );
      }
    };
    await Promise.all([work(left, 'left'), work(right, 'right')]);
    return { claims };
  }

  it('two workers claiming at once never take the same run; every run is taken once', async () => {
    await reset();
    const real = () => new PgWorkQueue(db, now);
    const ids = await enqueue(real(), 20);
    const { claims } = await race(real(), real());
    expect([...claims].sort()).toEqual([...ids].sort());
    expect(doubled(await effectsOf(db))).toEqual([]);
    expect((await effectsOf(db)).length).toBe(60);
  });

  it('NEGATIVE CONTROL: a claim that is not one compare-and-swap gives a run to both workers (caught)', async () => {
    await reset();
    const gate = barrier(2);
    await enqueue(new PgWorkQueue(db, now), 1);
    const { claims } = await race(new NaiveClaimQueue(db, now, gate), new NaiveClaimQueue(db, now, gate));
    expect(claims.length, 'the mutant gave the one run to both workers').toBe(2);
    // The check above ("no step doubled") fails: the run's unfenced work ran in both workers.
    expect(doubled(await effectsOf(db)), 'its work ran twice').toContain(`${claims[0] ?? ''}#0`);
  });

  /** Worker A claims, makes step 1 (durably or not), and dies; B takes over after the lease and finishes. */
  async function dieAfterStepOne(durable: boolean): Promise<{ late: unknown }> {
    await reset();
    const queueA = new PgWorkQueue(db, now);
    const queueB = new PgWorkQueue(db, now);
    const [id] = await enqueue(queueA, 1);
    const rowA = await queueA.claim('A', 1_000);
    if (rowA === null || id === undefined) throw new Error('A took nothing');
    const leaseA = { runId: rowA.id, holder: 'A', expiresAt: 0 };
    const write = (into: Kysely<CoreTables>) =>
      sql`insert into verify_queue_effects (run_id, step, holder) values (${rowA.id}, 1, 'A')`.execute(into);
    if (durable) {
      await queueA.advance(leaseA, 'step:1', async (trx) => {
        await write(trx);
      });
    } else {
      await write(db); // the MUTANT: the effect commits on its own, and A dies before its checkpoint
    }
    t.advance(2_000);
    expect(await queueB.recover(now())).toBe(1);
    const rowB = await queueB.claim('B', 60_000);
    if (rowB === null) throw new Error('B took nothing');
    await recordingExecutor(db, 'B', { steps: 3, stepMs: 1 })(contextOf(queueB, rowB, new AbortController().signal));
    const late = await queueA.advance(leaseA, 'step:2').catch((error: unknown) => error);
    return { late };
  }

  it('a worker that dies after step 1 is resumed at step 2 by the next; its late write is refused', async () => {
    const { late } = await dieAfterStepOne(true);
    const effects = await effectsOf(db);
    expect(doubled(effects)).toEqual([]);
    expect(effects.map((effect) => effect.step).sort()).toEqual([1, 2, 3]);
    expect(late).toBeInstanceOf(LeaseLost);
  });

  it('MUTANT: an effect committed apart from its checkpoint is made twice (caught)', async () => {
    await dieAfterStepOne(false);
    expect(doubled(await effectsOf(db)).length).toBeGreaterThan(0);
  });
});
