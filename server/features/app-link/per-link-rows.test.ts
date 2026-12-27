/**
 * A row for the hubs goes to the hub whose job it names (accounts phase 4b; ../activity-recording/outbox.ts,
 * ../ledger/hub-spend.ts): with two links stored, a project linked to a job of hub B only sends its spend to B's outbox,
 * stamped with B's job, and nothing of it to the first hub; a project with no job sends to the primary link; a row
 * naming a link no longer here is kept for nobody.
 */
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { enqueueActivityRow } from '../activity-recording/outbox.ts';
import { enqueueLocalSpend, projectHubLink, type LedgerSpend } from '../ledger/hub-spend.ts';
import { linkJob } from './ops/store.ts';

const A = 'link';
const B = 'hub-b';
const ON_B = '6c1d0f5f-0000-4000-8000-0000000000b1';
const NO_JOB = '6c1d0f5f-0000-4000-8000-0000000000b2';

describe('a row for the hubs goes to the hub whose job it names (accounts phase 4b)', () => {
  let t: TestServer;
  const db = () => t.handle.db;
  /** The rows waiting, by install (each link's own). */
  const outbox = async (): Promise<Record<string, string[]>> => {
    const rows = await sql<{ link_id: string; dedupe_key: string; payload: string }>`
      select link_id, dedupe_key, payload from link_outbox order by created_at, dedupe_key`.execute(db());
    const by: Record<string, string[]> = {};
    for (const row of rows.rows) (by[row.link_id] ??= []).push(row.dedupe_key);
    return by;
  };
  const spend = (ledgerRowId: string, projectId: string): LedgerSpend => ({
    ledgerRowId,
    orgId: LOCAL_ORG_ID,
    userId: LOCAL_USER_ID,
    outcome: 'ok',
    vendor: 'anthropic',
    modelId: 'anthropic/claude-sonnet-5-5',
    inputTokens: 10,
    outputTokens: 5,
    costUsd: 0.01,
    basis: 'price-table',
    feature: 'code',
    projectId,
    sessionId: null,
    taskId: null,
    at: new Date(),
  });

  beforeAll(async () => {
    t = await testServer();
    for (const [id, url] of [
      [A, 'https://hub-a.example'],
      [B, 'https://hub-b.example'],
    ] as const) {
      await sql`insert into app_links (id, install_id, hub_url, hub_name, owner_name, hub_version, hub_api_version,
          capabilities, heartbeat_ms, public_key, private_key_sealed, paired_at)
        values (${id}, ${`install-${id}`}, ${url}, 'Hub', 'Owner', '1.0.0', '2.11', '[]', 1000, 'pk', 'sealed',
          ${t.now().toISOString()})`.execute(db());
    }
    for (const id of [ON_B, NO_JOB]) {
      await sql`insert into code_projects (id, scope, org_id, owner_id, created_by, name, permission_mode, settings,
          created_at, updated_at) values (${id}, 'org', ${LOCAL_ORG_ID}, null, ${LOCAL_USER_ID}, 'P', 'ask', '{}',
          ${t.now().toISOString()}, ${t.now().toISOString()})`.execute(db());
    }
    await linkJob(db(), { projectId: ON_B, launchSiteJobId: 'job-b', businessId: 'biz-b' }, 'hub', t.now(), B);
  });
  afterAll(async () => {
    await t.close();
  });

  it('a project on a job of hub B only: its spend goes to B, stamped with B’s job; nothing to the first hub', async () => {
    expect(await projectHubLink(db(), ON_B)).toEqual({ launchSiteJobId: 'job-b', hubBusinessId: 'biz-b', linkId: B });
    expect(
      await db()
        .transaction()
        .execute((trx) => enqueueLocalSpend(trx, spend('row-1', ON_B))),
    ).toBe(true);
    expect(await outbox()).toEqual({ [`install-${B}`]: ['ledger:row-1'] });
    const payload = await sql<{
      payload: string;
    }>`select payload from link_outbox where dedupe_key = 'ledger:row-1'`.execute(db());
    expect(JSON.parse(payload.rows[0]?.payload ?? '{}')).toMatchObject({
      launchSiteJobId: 'job-b',
      hubBusinessId: 'biz-b',
    });
  });

  it('a project with no job sends to the primary link; a link no longer here keeps nothing', async () => {
    expect(
      await db()
        .transaction()
        .execute((trx) => enqueueLocalSpend(trx, spend('row-2', NO_JOB))),
    ).toBe(true);
    expect((await outbox())[`install-${A}`]).toEqual(['ledger:row-2']);
    const gone = await enqueueActivityRow(db(), {
      linkId: 'gone',
      kind: 'insight',
      occurredAt: new Date(),
      payload: {},
      eventId: 'e-gone',
    });
    expect(gone).toBe(false);
    expect(JSON.stringify(await outbox())).not.toContain('e-gone');
  });
});
