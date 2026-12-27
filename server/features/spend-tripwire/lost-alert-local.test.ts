/**
 * An open trip always has an alert the person can find: when every inbox item a trip filed is gone (deleted), the
 * next check files a fresh one, keeping the old ids so runs parked on them still resume with Resume. Owner's org
 * (2026-12-10): a trip open since 2026-12-01 whose one item had vanished paused every billed turn, unseen.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AttentionInbox } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { queueHarness } from '../work-queue/verify-queue.test-support.ts';
import { jsonOf } from './repo.ts';
import { checkAll, openTrip } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const HOUR = 3_600_000;

describe('an open spend trip whose alert is gone', () => {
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
    root = await mkdtemp(path.join(tmpdir(), 'cc-tripwire-lost-'));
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

  it('files a fresh alert on the next check, keeping the old id', async () => {
    const now = t.now();
    for (let hour = 2; hour <= 24; hour += 1) await spend(0.5, new Date(now.getTime() - hour * HOUR));
    await spend(20, new Date(now.getTime() - 10 * 60_000));
    await checkAll(t.built.services);
    const trip = await openTrip(t.built.services, LOCAL_ORG_ID);
    expect(trip).not.toBeNull();
    const first = trip === null ? undefined : jsonOf(trip.attention_ids)[0];
    expect(first).toBeDefined();

    // The alert vanishes (as the owner's did).
    await sql`delete from attention_items where id = ${first ?? ''}`.execute(t.handle.db);
    expect((await call<AttentionInbox>('GET', '/v1/attention?kind=spend_tripwire')).items).toEqual([]);

    await checkAll(t.built.services);
    const inbox = await call<AttentionInbox>('GET', '/v1/attention?kind=spend_tripwire');
    expect(inbox.items).toHaveLength(1);
    const after = await openTrip(t.built.services, LOCAL_ORG_ID);
    const ids = after === null ? [] : jsonOf(after.attention_ids);
    expect(ids, 'the old id stays, so runs parked on it still resume').toContain(first);
    expect(ids).toHaveLength(2);

    // While an alert exists, no more are filed.
    await checkAll(t.built.services);
    expect((await call<AttentionInbox>('GET', '/v1/attention?kind=spend_tripwire')).items).toHaveLength(1);
  });
});
