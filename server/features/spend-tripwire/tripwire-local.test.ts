/**
 * The spend tripwire in LOCAL mode (L.6; SQLite, the app's one person, the app's own spend): the settings save and
 * read back, a jump over the app's normal rate trips the wire ONCE (the partial unique index on open trips holds on
 * SQLite too), the app's one person gets the inbox item, a queued run parks at its claim while the trip is open, and
 * resuming re-arms it and resumes exactly that run. The old hosted build's admins and organisations are
 * ./verify-tripwire.test.ts's; the live-turn stop in the real app is ../work-queue/verify-local-queue.test.ts's.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AttentionInbox, SpendTripwireStatus } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { workQueueOf } from '../work-queue/state.ts';
import { queueHarness } from '../work-queue/verify-queue.test-support.ts';
import { adminsOf, checkAll, openTrip } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const HOUR = 3_600_000;

describe('the spend tripwire (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  const call = async <T>(method: string, url: string, body?: unknown) => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    if (response.statusCode !== 200)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  };
  const spend = async (usd: number, at: Date) => {
    await sql`insert into ai_ledger (id, org_id, user_id, project_id, model_id, outcome, cost_usd, created_at)
      values (${randomUUID()}, ${LOCAL_ORG_ID}, ${LOCAL_USER_ID}, ${projectId}, ${'openai/gpt-5-mini'}, ${'ok'},
        ${usd}, ${at})`.execute(t.handle.db);
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-tripwire-local-'));
    // The queue's worker claims nothing by itself here: the test asks it when it wants a claim.
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, [
      ...LOCAL_MODULES,
      queueHarness({ options: { concurrency: 1 } }),
    ]);
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Spend', source: { kind: 'empty' } }))
      .id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it("names the app's one person as its admin", async () => {
    expect(await adminsOf(t.built.services, LOCAL_ORG_ID)).toEqual([LOCAL_USER_ID]);
  });

  it('saves the settings and reads them back', async () => {
    const saved = await call<SpendTripwireStatus>('PUT', '/v1/spend-tripwire', {
      enabled: true,
      factor: 3,
      floorUsdPerHour: 1,
      windowMinutes: 60,
      baselineHours: 24,
    });
    expect(saved.state).toBe('armed');
    expect(saved.settings).toEqual({
      enabled: true,
      factor: 3,
      floorUsdPerHour: 1,
      windowMinutes: 60,
      baselineHours: 24,
    });
    expect(saved.canManage).toBe(true);
  });

  it("does not trip on a subscription's equivalent cost, which is not billed", async () => {
    const now = t.now();
    for (let minutes = 5; minutes <= 50; minutes += 15)
      await sql`insert into ai_ledger (id, org_id, user_id, project_id, model_id, outcome, cost_usd, created_at,
          reported_by, billed)
        values (${randomUUID()}, ${LOCAL_ORG_ID}, ${LOCAL_USER_ID}, ${projectId}, ${'claude-opus-5-5'}, ${'ok'},
          ${12.5}, ${new Date(now.getTime() - minutes * 60_000)}, ${'claude-code'}, ${0})`.execute(t.handle.db);
    const results = await checkAll(t.built.services);
    expect(results.filter((result) => result.tripped)).toEqual([]);
    expect(await openTrip(t.built.services, LOCAL_ORG_ID)).toBeNull();
  });

  it('trips once on a jump, parks a queued run, and resumes it', async () => {
    const now = t.now();
    // A normal day: $0.50 an hour; then $20 in the last hour.
    for (let hour = 2; hour <= 24; hour += 1) await spend(0.5, new Date(now.getTime() - hour * HOUR));
    await spend(20, new Date(now.getTime() - 10 * 60_000));
    const first = await checkAll(t.built.services);
    const again = await checkAll(t.built.services);
    expect(first.filter((result) => result.tripped).length).toBe(1);
    expect(again.filter((result) => result.tripped).length, 'an open trip is not tripped again').toBe(0);
    const trip = await openTrip(t.built.services, LOCAL_ORG_ID);
    expect(trip).not.toBeNull();
    const inbox = await call<AttentionInbox>('GET', '/v1/attention?kind=spend_tripwire');
    expect(inbox.items.map((item) => item.urgency)).toEqual(['high']);

    const state = workQueueOf(t.built.services);
    const run = await state.queue.enqueue({
      owner: { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID },
      projectId,
      work: { kind: 'subagent', sessionId: randomUUID(), parentSessionId: randomUUID() },
      ledger: { kind: 'project', projectId },
      budget: { maxCostUsd: null, maxWallMs: null },
    });
    await state.runner?.tick();
    // The claim is taken, then the park check runs in the worker: wait for it to settle.
    let parked = await state.queue.get(run.id);
    for (let wait = 0; wait < 100 && parked?.state === 'running'; wait += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      parked = await state.queue.get(run.id);
    }
    expect(parked?.state, 'a queued run parks at its claim while the wire is tripped').toBe('parked');

    const status = await call<SpendTripwireStatus>('GET', '/v1/spend-tripwire');
    expect(status.state).toBe('tripped');
    const resumed = await call<SpendTripwireStatus>('POST', '/v1/spend-tripwire/resume');
    expect(resumed.state).toBe('armed');
    const after = await state.queue.get(run.id);
    expect(['resumed', 'running', 'failed']).toContain(after?.state);
    expect(after?.state, 'resumed, not left parked').not.toBe('parked');
  });
});
