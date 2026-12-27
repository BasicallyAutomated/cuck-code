/**
 * The durable queue on SQLite (L.6; local mode): enqueueing twice with one dedupe key is one run; the claim takes the
 * highest priority first and nothing twice; a step's effect commits with its checkpoint; a worker whose lease expired
 * writes nothing (`LeaseLost`); the resume sweep puts an expired run back; a parked run is resumed through the
 * person's endpoint (with a new cap). The two-process race and the kill are ./verify-local-queue.test.ts's; the
 * The old hosted database claim's mutants are ./verify-queue-claim.test.ts's.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { QueuedRun } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { json } from './repo.ts';
import { workQueueOf } from './state.ts';
import { LeaseLost, type EnqueueRequest } from './store.ts';
import { queueHarness } from './verify-queue.test-support.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('the durable queue (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  const request = (extra: Partial<EnqueueRequest> = {}): EnqueueRequest => ({
    owner: { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID },
    projectId,
    work: { kind: 'subagent', sessionId: randomUUID(), parentSessionId: randomUUID() },
    ledger: { kind: 'project', projectId },
    budget: { maxCostUsd: null, maxWallMs: null },
    ...extra,
  });
  const queue = () => workQueueOf(t.built.services).queue;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-queue-local-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, [
      ...LOCAL_MODULES,
      queueHarness({ options: { concurrency: 0 } }),
    ]);
    const project = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'Queue', source: { kind: 'empty' } },
    });
    projectId = project.json<{ id: string }>().id;
    await sql`create table queue_local_effects (run_id text not null, step integer not null)`.execute(t.handle.db);
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('dedupes, claims by priority and never twice', async () => {
    const low = await queue().enqueue(request({ dedupeKey: 'once' }));
    const again = await queue().enqueue(request({ dedupeKey: 'once' }));
    expect(again.id).toBe(low.id);
    const high = await queue().enqueue(request({ priority: 5 }));
    const first = await queue().claim('w1', 60_000);
    const second = await queue().claim('w2', 60_000);
    const third = await queue().claim('w3', 60_000);
    expect([first?.id, second?.id]).toEqual([high.id, low.id]);
    expect(third).toBeNull();
    expect(first?.lease_expires_at).toBeInstanceOf(Date);
    expect(first?.attempts).toBe(1);
  });

  it('commits an effect with its checkpoint, and refuses a worker whose lease expired', async () => {
    const run = await queue().enqueue(request());
    const claimed = await queue().claim('w1', 1_000);
    expect(claimed?.id).toBe(run.id);
    const lease = { runId: run.id, holder: 'w1', expiresAt: (claimed?.lease_expires_at ?? new Date()).getTime() };
    await queue().advance(lease, 'step:1', async (trx) => {
      await sql`insert into queue_local_effects (run_id, step) values (${run.id}, 1)`.execute(trx);
    });
    expect((await queue().get(run.id))?.checkpoint).toBe('step:1');
    t.advance(5_000);
    await expect(
      queue().advance(lease, 'step:2', async (trx) => {
        await sql`insert into queue_local_effects (run_id, step) values (${run.id}, 2)`.execute(trx);
      }),
    ).rejects.toBeInstanceOf(LeaseLost);
    const effects = await sql<{ step: number }>`select step from queue_local_effects where run_id = ${run.id}`.execute(
      t.handle.db,
    );
    expect(effects.rows.map((row) => row.step)).toEqual([1]);
    expect(await queue().recover(t.now())).toBeGreaterThanOrEqual(1);
    const back = await queue().get(run.id);
    expect(back?.state).toBe('queued');
    expect(back?.checkpoint, 'resumes from its last finished step').toBe('step:1');
  });

  it("resumes the person's parked run with a new cap", async () => {
    const run = await queue().enqueue(request({ budget: { maxCostUsd: 1, maxWallMs: null }, priority: 10 }));
    const claimed = await queue().claim('w1', 60_000);
    expect(claimed?.id).toBe(run.id);
    const lease = { runId: run.id, holder: 'w1', expiresAt: (claimed?.lease_expires_at ?? new Date()).getTime() };
    await queue().park(lease, { kind: 'budget', spentUsd: 1, capUsd: 1 });
    const resumed = await t.request('POST', `/v1/code/runs/${run.id}/resume`, {
      token: TOKEN,
      body: { maxCostUsd: 5 },
    });
    expect(resumed.statusCode, resumed.body).toBe(200);
    expect(resumed.json<QueuedRun>().state).toBe('resumed');
    const stored = await queue().get(run.id);
    expect(stored === null ? null : json(stored.budget).maxCostUsd, 'the new cap').toBe(5);
    const twice = await t.request('POST', `/v1/code/runs/${run.id}/resume`, { token: TOKEN, body: {} });
    expect(twice.statusCode, 'a run not waiting any more').toBe(409);
  });
});
