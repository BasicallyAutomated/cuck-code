/**
 * Cost reports in LOCAL mode (L.7; A4b.11 per project and feature, machine time from the kept fleet minutes), on
 * SQLite with the local app's modules and its one person (who manages the app):
 *
 *  - a feature's dollars are its sessions' priced calls; an unpriced call is counted beside them, never as $0;
 *  - its machine time is the fleet history's minutes in the month (the tables the cost-reports module brings in local
 *    mode: ./migrations/0001_local_fleet_minutes.sql), in dollars only at the app's own rate;
 *  - a run with no session is machine time outside sessions;
 *  - the tier report counts the same calls per tier.
 *
 * The planted rows are the oracle; the manager/member split is ./verify-cost-reports.test.ts on the old hosted database.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CostReport, TierReport } from '../../../src/api/contract/index.ts';
import { fleetMinutesDb } from '../../core/fleet-minutes.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { insertLedgerRow } from '../ledger/repo.ts';

const TOKEN = 'local-costs-token-0123456789abcdef0123456789';

describe('cost reports (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId = '';
  let sessionId = '';
  const call = async <T>(method: string, url: string, body?: unknown, status = 200): Promise<T> => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  };
  const ledger = (costUsd: number | null, tier: 'fast' | 'strong') =>
    insertLedgerRow(t.handle.db, {
      id: randomUUID(),
      orgId: LOCAL_ORG_ID,
      userId: LOCAL_USER_ID,
      projectId,
      role: 'coder',
      feature: 'agent',
      outcome: 'ok',
      accountId: null,
      accountLabel: null,
      modelId: 'anthropic/claude-sonnet-5-5',
      tier,
      reason: null,
      hops: [],
      inputTokens: 1,
      outputTokens: 1,
      costUsd,
      costGap: costUsd === null ? 'no price' : null,
      at: t.now(),
      context: { kind: 'session', projectId, sessionId },
    });
  const run = (session: string | null, minutes: number) => {
    const end = t.now();
    return fleetMinutesDb(t.handle.db)
      .insertInto('fleet_job_runs')
      .values({
        id: randomUUID(),
        machine_id: 'this-machine',
        job_id: randomUUID(),
        org_id: LOCAL_ORG_ID,
        project_id: projectId,
        session_id: session,
        label: 'tests',
        memory_bytes: 0,
        cores: 1,
        admitted_at: new Date(end.getTime() - minutes * 60_000),
        seen_at: end,
        ended_at: end,
      })
      .execute();
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-costs-local-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Costs', source: { kind: 'empty' } }))
      .id;
    sessionId = (
      await call<{ id: string }>('POST', `/v1/code/projects/${projectId}/sessions`, {
        toolHost: 'server',
        permissionMode: 'ask',
      })
    ).id;
  }, 60_000);
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('a feature: priced dollars, unpriced counted, machine minutes; dollars only at the app’s rate', async () => {
    await ledger(0.25, 'strong');
    await ledger(0.5, 'fast');
    await ledger(null, 'fast');
    await run(sessionId, 12);
    await run(null, 6);
    const before = await call<CostReport>('GET', '/v1/governance/costs');
    const feature = before.features.find((row) => row.projectId === projectId);
    expect(feature).toMatchObject({
      calls: 3,
      costUsd: 0.75,
      unpricedCalls: 1,
      machineMinutes: 12,
      machineCostUsd: null,
    });
    expect(feature?.sessions.map((session) => session.sessionId)).toEqual([sessionId]);
    expect(before.outsideSessions.machineMinutes).toBe(6);
    expect(before.machineRateUsdPerHour).toBeNull();
    // The app's machine-hour rate (in the old hosted build the quotas module's row; the report reads only the rate).
    await sql`insert into compute_quotas (scope_kind, scope_id, org_id, machine_rate_usd_per_hour, set_at)
      values ('org', ${LOCAL_ORG_ID}, ${LOCAL_ORG_ID}, 3, ${t.now()})`.execute(t.handle.db);
    const priced = await call<CostReport>('GET', '/v1/governance/costs');
    expect(priced.machineRateUsdPerHour).toBe(3);
    expect(priced.features.find((row) => row.projectId === projectId)?.machineCostUsd).toBe(0.6);
  });

  it('the tier report counts the same calls per tier', async () => {
    const tiers = await call<TierReport>('GET', '/v1/governance/tiers');
    const calls = Object.fromEntries(tiers.rows.map((row) => [row.tier, row.calls]));
    expect(calls).toMatchObject({ fast: 2, strong: 1 });
    expect(tiers.untieredCalls).toBe(0);
  });
});
