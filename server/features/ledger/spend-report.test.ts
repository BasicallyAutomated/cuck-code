/**
 * The Spending tab's report (./report.ts) and the ledger's new reads (./service.ts), on the engine's real database
 * through the real routes: seeded ledger rows give totals equal to their sum, per group and overall; a group whose
 * calls are all unpriced answers `costUsd: null` (never 0); billed and subscription-equivalent cost stay apart; a
 * daylight-saving day in America/Chicago folds its 23 or 25 UTC hours into the right local day (and a half-hour zone
 * its quarter hours); hours and days; every filter combines; cache tokens round-trip; onLedgerInserted fires once per
 * insert; the ledger list's new filters and fields; the CSV export and its row cap.
 *
 * Postgres is not here: the engine is SQLite only since L.13 (the hosted dialect lives on `archive/server-mode`).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  LEDGER_CSV_HEADER,
  LEDGER_EXPORT_MAX_ROWS,
  SPEND_NONE_KEY,
  SPEND_SYSTEM_KEYS,
  SPEND_SYSTEM_RULES,
  systemOf,
  type LedgerPage,
  type SpendReport,
  type SpendTotals,
} from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { exportLedger } from './service.ts';
import { insertLedgerRow, onLedgerInserted, spendLedgerDb, type LedgerInserted } from './repo.ts';
import { systemCaseSql } from './systems-sql.ts';
import { sql } from 'kysely';

interface Seed {
  readonly at: string;
  readonly role?: string;
  readonly feature?: string | null;
  readonly reportedBy?: 'claude-code' | 'opencode' | null;
  readonly billed?: boolean;
  readonly outcome?: 'ok' | 'failed' | 'parked';
  readonly project?: string | null;
  readonly session?: string | null;
  readonly model?: string;
  readonly account?: string | null;
  readonly tokensIn?: number;
  readonly tokensOut?: number;
  readonly cacheRead?: number;
  readonly costUsd?: number | null;
}

describe('the spend report', () => {
  let t: TestServer;

  beforeAll(async () => {
    t = await testServer();
    // The first signed-in call makes the local person and organisation.
    await t.request('GET', '/v1/ai-ledger?limit=1');
  });
  afterAll(async () => t.close());

  const seed = async (rows: readonly Seed[]): Promise<void> => {
    for (const row of rows) {
      const costUsd = row.costUsd === undefined ? 0.01 : row.costUsd;
      await spendLedgerDb(t.handle.db)
        .insertInto('ai_ledger')
        .values({
          id: randomUUID(),
          org_id: LOCAL_ORG_ID,
          user_id: LOCAL_USER_ID,
          project_id: row.project === undefined ? 'p-alpha' : row.project,
          account_id: null,
          account_label: row.account ?? null,
          model_id: row.model ?? 'anthropic/claude-sonnet-5-5',
          role: row.role ?? 'coder',
          tier: null,
          feature: row.feature === undefined ? 'agent' : row.feature,
          outcome: row.outcome ?? 'ok',
          input_tokens: row.tokensIn ?? 100,
          output_tokens: row.tokensOut ?? 10,
          cache_read_tokens: row.cacheRead ?? 0,
          cache_write_tokens: 0,
          cost_usd: costUsd === null ? null : String(costUsd),
          cost_gap: costUsd === null ? 'no price' : null,
          pool_level: null,
          pool_owner_id: null,
          pool_position: null,
          // An environment account names itself only in its answering hop (the report reads it from there).
          hops:
            row.account === undefined || row.account === null
              ? '[]'
              : JSON.stringify([
                  {
                    modelId: row.model ?? 'anthropic/claude-sonnet-5-5',
                    accountId: row.account,
                    tier: 'standard',
                    trigger: null,
                    detail: null,
                    at: row.at,
                  },
                ]),
          created_at: new Date(row.at),
          context: null,
          context_kind: null,
          session_id: row.session ?? null,
          task_id: null,
          reported_by: row.reportedBy ?? null,
          billed: row.billed ?? true,
        })
        .execute();
    }
  };

  const report = async (params: Readonly<Record<string, string>>): Promise<SpendReport> => {
    const response = await t.request('GET', `/v1/spend/report?${new URLSearchParams(params).toString()}`);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<SpendReport>();
  };

  const sumOf = (list: readonly SpendTotals[], field: keyof SpendTotals): number =>
    list.reduce((sum, totals) => sum + (totals[field] ?? 0), 0);

  // ── A week in January: groups, sums, unpriced, billed vs equivalent, filters ─────────────────────────

  const JAN = { from: '2026-01-05T00:00:00.000Z', to: '2026-01-12T00:00:00.000Z', tz: 'UTC' } as const;
  const day = (n: number, hour = 10): string =>
    `2026-01-${String(5 + n).padStart(2, '0')}T${String(hour).padStart(2, '0')}:15:00.000Z`;

  beforeAll(async () => {
    await seed([
      { at: day(0), project: 'p-alpha', session: 's-1', costUsd: 0.5, tokensIn: 1000, tokensOut: 100 },
      { at: day(0, 11), project: 'p-alpha', session: 's-1', role: 'fast', feature: 'router', costUsd: 0.01 },
      { at: day(1), project: 'p-alpha', session: 's-2', role: 'fast', feature: 'agent', costUsd: 0.02 },
      { at: day(1), project: 'p-beta', role: 'reviewer', feature: 'reviewer', costUsd: 0.25, tokensIn: 400 },
      {
        at: day(2),
        project: 'p-beta',
        feature: 'coding',
        model: 'fireworks/glm-5p3',
        costUsd: null,
        tokensIn: 900,
        tokensOut: 40,
      },
      {
        at: day(2, 12),
        project: 'p-beta',
        feature: 'coding',
        model: 'fireworks/glm-5p3',
        costUsd: null,
        tokensIn: 100,
        tokensOut: 60,
      },
      {
        at: day(3),
        project: 'p-beta',
        feature: 'engine.claude-code',
        reportedBy: 'claude-code',
        billed: false,
        account: 'acct-claude',
        costUsd: 1.5,
        tokensIn: 5000,
      },
      { at: day(3, 14), project: 'p-beta', account: 'acct-claude', costUsd: 0.4 },
      { at: day(4), project: null, feature: 'chat', costUsd: 0.03 },
      { at: day(4, 15), project: 'p-alpha', outcome: 'failed', costUsd: null, tokensIn: 0, tokensOut: 0 },
      { at: day(5), project: 'p-alpha', outcome: 'parked', costUsd: null, tokensIn: 0, tokensOut: 0 },
      // Outside the period: never counted.
      { at: '2026-01-04T23:59:59.000Z', project: 'p-alpha', costUsd: 9 },
      { at: '2026-01-12T00:00:00.000Z', project: 'p-alpha', costUsd: 9 },
    ]);
  });

  it('gives totals equal to the sum of the rows, per group and overall', async () => {
    const byProject = await report({ ...JAN, bucket: 'day', groupBy: 'project' });
    expect(byProject.totals.calls).toBe(11);
    expect(byProject.totals.failed).toBe(1);
    expect(byProject.totals.parked).toBe(1);
    expect(byProject.totals.costUsd).toBeCloseTo(0.5 + 0.01 + 0.02 + 0.25 + 0.4 + 0.03, 9);
    expect(byProject.totals.equivalentUsd).toBeCloseTo(1.5, 9);
    const groups = byProject.groups.map((group) => group.totals);
    for (const field of ['calls', 'tokensIn', 'tokensOut', 'unpricedCalls', 'unpricedTokens'] as const)
      expect(sumOf(groups, field), field).toBe(byProject.totals[field]);
    expect(sumOf(groups, 'costUsd')).toBeCloseTo(byProject.totals.costUsd ?? 0, 9);
    const keys = byProject.groups.map((group) => group.key);
    expect(new Set(keys)).toEqual(new Set(['p-alpha', 'p-beta', SPEND_NONE_KEY]));
    // The series adds up to the same totals.
    const pointCalls = byProject.series.flatMap((point) => point.groups.map((group) => group.totals.calls));
    expect(pointCalls.reduce((a, b) => a + b, 0)).toBe(11);
    expect(byProject.series).toHaveLength(7);
  });

  it('answers null, never 0, for a group whose calls are all unpriced, and counts them', async () => {
    const byModel = await report({ ...JAN, bucket: 'day', groupBy: 'model' });
    const glm = byModel.groups.find((group) => group.key === 'fireworks/glm-5p3');
    expect(glm?.totals.costUsd).toBeNull();
    expect(glm?.totals.equivalentUsd).toBeNull();
    expect(glm?.totals.unpricedCalls).toBe(2);
    expect(glm?.totals.unpricedTokens).toBe(900 + 40 + 100 + 60);
    const bySystem = await report({ ...JAN, bucket: 'day', groupBy: 'system' });
    expect(bySystem.groups.find((group) => group.key === 'other:coding')?.totals.costUsd).toBeNull();
  });

  it('counts as unpriced only the calls that ran: a parked or failed call is not "a call with no price"', async () => {
    await seed([
      { at: '2026-05-04T10:00:00.000Z', model: 'x/unpriced-ran', costUsd: null, tokensIn: 50, tokensOut: 5 },
      {
        at: '2026-05-04T10:05:00.000Z',
        model: 'x/unpriced-ran',
        costUsd: null,
        outcome: 'parked',
        tokensIn: 0,
        tokensOut: 0,
      },
      {
        at: '2026-05-04T10:10:00.000Z',
        model: 'x/unpriced-ran',
        costUsd: null,
        outcome: 'failed',
        tokensIn: 30,
        tokensOut: 0,
      },
    ]);
    const byModel = await report({
      from: '2026-05-04T00:00:00.000Z',
      to: '2026-05-05T00:00:00.000Z',
      tz: 'UTC',
      bucket: 'day',
      groupBy: 'model',
    });
    const group = byModel.groups.find((entry) => entry.key === 'x/unpriced-ran');
    expect(group?.totals).toMatchObject({
      calls: 3,
      failed: 1,
      parked: 1,
      costUsd: null,
      unpricedCalls: 1,
      unpricedTokens: 55,
    });
  });

  it('keeps billed cost and subscription-equivalent cost apart, and says which a group was', async () => {
    const bySystem = await report({ ...JAN, bucket: 'day', groupBy: 'system' });
    const claude = bySystem.groups.find((group) => group.key === 'claude-code');
    expect(claude?.billed).toBe('no');
    expect(claude?.totals.costUsd).toBeNull();
    expect(claude?.totals.equivalentUsd).toBeCloseTo(1.5, 9);
    expect(bySystem.groups.find((group) => group.key === 'coding-agent')?.billed).toBe('yes');
    const byAccount = await report({ ...JAN, bucket: 'day', groupBy: 'account' });
    const account = byAccount.groups.find((group) => group.key === 'acct-claude');
    expect(account?.billed).toBe('mixed');
    expect(account?.totals.costUsd).toBeCloseTo(0.4, 9);
    expect(account?.totals.equivalentUsd).toBeCloseTo(1.5, 9);
    expect(account?.label).toBe('acct-claude');
  });

  it('names the router, the older router calls and the reviewer apart', async () => {
    const bySystem = await report({ ...JAN, bucket: 'day', groupBy: 'system' });
    const calls = (key: string) => bySystem.groups.find((group) => group.key === key)?.totals.calls;
    expect(calls('router')).toBe(1);
    expect(calls('router-legacy')).toBe(1);
    expect(calls('auto-reviewer')).toBe(1);
    expect(calls('chat')).toBe(1);
  });

  it('combines every filter', async () => {
    const alphaAgent = await report({
      ...JAN,
      bucket: 'day',
      groupBy: 'session',
      project: 'p-alpha',
      system: 'coding-agent',
    });
    // p-alpha's coding-agent rows: the priced one (s-1), the failed and the parked (no session).
    expect(alphaAgent.totals.calls).toBe(3);
    expect(alphaAgent.groups.map((group) => group.key).sort()).toEqual([SPEND_NONE_KEY, 's-1'].sort());
    const one = await report({
      ...JAN,
      bucket: 'day',
      groupBy: 'model',
      project: 'p-alpha',
      session: 's-1',
      system: 'router',
    });
    expect(one.totals.calls).toBe(1);
    const glmBeta = await report({
      ...JAN,
      bucket: 'day',
      groupBy: 'project',
      model: 'fireworks/glm-5p3',
      project: 'p-beta',
    });
    expect(glmBeta.totals.calls).toBe(2);
    const noProject = await report({ ...JAN, bucket: 'day', groupBy: 'system', project: SPEND_NONE_KEY });
    expect(noProject.groups.map((group) => group.key)).toEqual(['chat']);
    const account = await report({
      ...JAN,
      bucket: 'day',
      groupBy: 'system',
      account: 'acct-claude',
      system: 'claude-code',
    });
    expect(account.totals.calls).toBe(1);
  });

  it('answers hours or days', async () => {
    const oneDay = { from: '2026-01-05T00:00:00.000Z', to: '2026-01-06T00:00:00.000Z', tz: 'UTC', groupBy: 'system' };
    const hours = await report({ ...oneDay, bucket: 'hour' });
    expect(hours.series).toHaveLength(24);
    expect(hours.series[10]?.groups.map((group) => group.key)).toEqual(['coding-agent']);
    expect(hours.series[11]?.groups.map((group) => group.key)).toEqual(['router']);
    const days = await report({ ...oneDay, bucket: 'day' });
    expect(days.series).toHaveLength(1);
    expect(days.series[0]?.groups.map((group) => group.totals.calls).reduce((a, b) => a + b, 0)).toBe(2);
  });

  // ── Daylight saving ───────────────────────────────────────────────────────────────────────────────

  const hourly = (fromIso: string, hours: number, project: string): Seed[] =>
    Array.from({ length: hours }, (_, index) => ({
      at: new Date(Date.parse(fromIso) + index * 3_600_000 + 60_000).toISOString(),
      project,
      costUsd: 0.001,
    }));

  it('folds a fall-back day in America/Chicago (25 hours) and a spring-forward day (23 hours) into one local day each', async () => {
    // 2026-11-01 Chicago: midnight is 05:00Z (CDT), the next midnight 06:00Z (CST): 25 UTC hours.
    await seed([
      { at: '2026-11-01T04:30:00.000Z', project: 'p-dst' },
      ...hourly('2026-11-01T05:00:00.000Z', 25, 'p-dst'),
      { at: '2026-11-02T06:10:00.000Z', project: 'p-dst' },
    ]);
    const fall = await report({
      from: '2026-10-31T05:00:00.000Z',
      to: '2026-11-03T06:00:00.000Z',
      tz: 'America/Chicago',
      bucket: 'day',
      groupBy: 'project',
      project: 'p-dst',
    });
    expect(fall.series.map((point) => point.start)).toEqual([
      '2026-10-31T05:00:00.000Z',
      '2026-11-01T05:00:00.000Z',
      '2026-11-02T06:00:00.000Z',
    ]);
    expect(fall.series.map((point) => point.groups[0]?.totals.calls ?? 0)).toEqual([1, 25, 1]);
    // By hour, the repeated 1 a.m. is two buckets: the local day has 25 of them.
    const fallHours = await report({
      from: '2026-11-01T05:00:00.000Z',
      to: '2026-11-02T06:00:00.000Z',
      tz: 'America/Chicago',
      bucket: 'hour',
      groupBy: 'project',
      project: 'p-dst',
    });
    expect(fallHours.series).toHaveLength(25);
    expect(fallHours.series.every((point) => point.groups[0]?.totals.calls === 1)).toBe(true);

    // 2026-03-08 Chicago: midnight is 06:00Z (CST), the next 05:00Z (CDT): 23 UTC hours.
    await seed([
      ...hourly('2026-03-08T06:00:00.000Z', 23, 'p-spring'),
      { at: '2026-03-09T05:20:00.000Z', project: 'p-spring' },
    ]);
    const spring = await report({
      from: '2026-03-08T06:00:00.000Z',
      to: '2026-03-10T05:00:00.000Z',
      tz: 'America/Chicago',
      bucket: 'day',
      groupBy: 'project',
      project: 'p-spring',
    });
    expect(spring.series.map((point) => point.start)).toEqual(['2026-03-08T06:00:00.000Z', '2026-03-09T05:00:00.000Z']);
    expect(spring.series.map((point) => point.groups[0]?.totals.calls ?? 0)).toEqual([23, 1]);
  });

  it('splits a half-hour zone’s days at its own midnight (Asia/Kolkata: quarter-hour slots)', async () => {
    // Kolkata is UTC+05:30: 18:20Z is 23:50 on the 14th, 18:40Z is 00:10 on the 15th.
    await seed([
      { at: '2026-02-14T18:20:00.000Z', project: 'p-ist' },
      { at: '2026-02-14T18:40:00.000Z', project: 'p-ist' },
    ]);
    const ist = await report({
      from: '2026-02-13T18:30:00.000Z',
      to: '2026-02-15T18:30:00.000Z',
      tz: 'Asia/Kolkata',
      bucket: 'day',
      groupBy: 'project',
      project: 'p-ist',
    });
    expect(ist.series.map((point) => point.start)).toEqual(['2026-02-13T18:30:00.000Z', '2026-02-14T18:30:00.000Z']);
    expect(ist.series.map((point) => point.groups[0]?.totals.calls ?? 0)).toEqual([1, 1]);
  });

  it('refuses a period that runs backwards, too long for hours, or an unknown zone', async () => {
    for (const params of [
      { ...JAN, to: JAN.from, bucket: 'day', groupBy: 'system' },
      { ...JAN, from: '2025-01-01T00:00:00.000Z', bucket: 'hour', groupBy: 'system' },
      { ...JAN, tz: 'Mars/Olympus', bucket: 'day', groupBy: 'system' },
    ]) {
      const response = await t.request('GET', `/v1/spend/report?${new URLSearchParams(params).toString()}`);
      expect(response.statusCode, JSON.stringify(params)).toBe(400);
    }
  });

  // ── The writer: cache tokens and the listener ─────────────────────────────────────────────────────

  it('round-trips cache tokens through insertLedgerRow and tells every listener once per insert', async () => {
    const heard: LedgerInserted[] = [];
    const stop = onLedgerInserted((row) => heard.push(row));
    const id = randomUUID();
    const at = new Date('2026-04-02T10:00:00.000Z');
    await insertLedgerRow(t.handle.db, {
      id,
      orgId: LOCAL_ORG_ID,
      userId: LOCAL_USER_ID,
      projectId: 'p-cache',
      role: 'coder',
      feature: 'agent',
      outcome: 'ok',
      accountId: null,
      accountLabel: null,
      modelId: 'anthropic/claude-sonnet-5-5',
      tier: 'standard',
      reason: null,
      hops: [],
      inputTokens: 1200,
      outputTokens: 80,
      cacheReadTokens: 9000,
      cacheWriteTokens: 300,
      costUsd: 0.02,
      costGap: null,
      at,
    });
    stop();
    // After unsubscribing, nothing more is heard.
    await insertLedgerRow(t.handle.db, {
      id: randomUUID(),
      orgId: LOCAL_ORG_ID,
      userId: LOCAL_USER_ID,
      projectId: 'p-cache',
      role: 'coder',
      feature: 'agent',
      outcome: 'ok',
      accountId: null,
      accountLabel: null,
      modelId: 'anthropic/claude-sonnet-5-5',
      tier: 'standard',
      reason: null,
      hops: [],
      inputTokens: 1,
      outputTokens: 1,
      costUsd: 0.001,
      costGap: null,
      at,
    });
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({ id, orgId: LOCAL_ORG_ID, costUsd: 0.02, equivalentUsd: null, billed: true });
    expect(heard[0]?.createdAt.toISOString()).toBe(at.toISOString());

    const cached = await report({
      from: '2026-04-02T00:00:00.000Z',
      to: '2026-04-03T00:00:00.000Z',
      tz: 'UTC',
      bucket: 'day',
      groupBy: 'project',
      project: 'p-cache',
    });
    expect(cached.totals.cacheRead).toBe(9000);
    expect(cached.totals.cacheWrite).toBe(300);
    const page = await t.request('GET', '/v1/ai-ledger?limit=10&projectId=p-cache');
    const row = page.json<LedgerPage>().rows.find((each) => each.id === id);
    expect(row).toMatchObject({ cacheReadTokens: 9000, cacheWriteTokens: 300, system: 'coding-agent', billed: true });
  });

  // ── The ledger list and the export ────────────────────────────────────────────────────────────────

  const list = async (query: string): Promise<LedgerPage['rows']> => {
    const response = await t.request('GET', `/v1/ai-ledger?limit=100${query}`);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<LedgerPage>().rows;
  };

  it('filters the ledger list by system, role, feature, model and period, and carries the new fields', async () => {
    const period = `&from=${JAN.from}&to=${JAN.to}`;
    expect(await list(period)).toHaveLength(11);
    const router = await list(`${period}&system=router`);
    expect(router.map((row) => row.feature)).toEqual(['router']);
    const legacy = await list(`${period}&system=router-legacy`);
    expect(legacy.map((row) => [row.role, row.feature])).toEqual([['fast', 'agent']]);
    expect(await list(`${period}&role=reviewer`)).toHaveLength(1);
    expect(await list(`${period}&feature=coding&model=fireworks/glm-5p3`)).toHaveLength(2);
    const claude = await list(`${period}&system=claude-code`);
    expect(claude).toHaveLength(1);
    expect(claude[0]).toMatchObject({ reportedBy: 'claude-code', billed: false, system: 'claude-code' });
    const withSession = await list(`${period}&sessionId=s-2`);
    expect(withSession[0]).toMatchObject({ sessionId: 's-2', taskId: null, contextKind: null });
  });

  it('files every row under the same system in SQL as systemOf does (negative control: a mutant rule list differs)', async () => {
    const period = `&from=${JAN.from}&to=${JAN.to}`;
    let seen = 0;
    for (const system of SPEND_SYSTEM_KEYS) {
      const rows = await list(`${period}&system=${system}`);
      for (const row of rows) expect(row.system, `${String(row.role)}/${String(row.feature)}`).toBe(system);
      seen += rows.length;
    }
    expect(seen).toBe(11);
    const mutant = SPEND_SYSTEM_RULES.map((rule) =>
      rule.system === 'router' ? { ...rule, system: 'coding-agent' as const } : rule,
    );
    const differs = await sql<{ n: number }>`select count(*) as n from ai_ledger
      where ${systemCaseSql(mutant)} <> ${systemCaseSql()}`.execute(t.handle.db);
    expect(Number(differs.rows[0]?.n)).toBeGreaterThan(0);
    expect(systemOf('fast', 'router', null)).toBe('router');
  });

  it('exports the matching calls as CSV, and refuses past its row cap rather than cut it short', async () => {
    const response = await t.request(
      'GET',
      `/v1/ai-ledger/export?format=csv&from=${JAN.from}&to=${JAN.to}&projectId=p-beta`,
    );
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['content-type']).toContain('text/csv');
    const lines = response.body.split('\n');
    expect(lines[0]).toBe(LEDGER_CSV_HEADER.join(','));
    expect(lines).toHaveLength(1 + 5);
    expect(lines.some((line) => line.includes('engine.claude-code') && line.includes(',no,'))).toBe(true);

    expect(LEDGER_EXPORT_MAX_ROWS).toBe(50_000);
    const env = { db: t.handle.db, key: Buffer.alloc(32), now: () => new Date() };
    const actor = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: 'owner' };
    const query = { format: 'csv', from: JAN.from, to: JAN.to, projectId: 'p-beta' } as const;
    await expect(exportLedger(env, actor, query, 4)).rejects.toThrow(/More than 4 calls match/);
    const exact = await exportLedger(env, actor, query, 5);
    expect(new TextDecoder().decode(exact.bytes).split('\n')).toHaveLength(6);
  });
});
