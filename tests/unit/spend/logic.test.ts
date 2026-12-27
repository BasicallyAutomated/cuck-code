/**
 * The Spending tab's pure parts (src/app/spend): periods in the viewer's days, the URL state, the figures (billed
 * apart from a subscription's equivalent, unpriced never $0), the stacked series, the group CSV, the system names
 * and the limit editor's bodies. Each claim has a negative control where a wrong reading would also pass.
 */
import { describe, expect, it } from 'vitest';
import {
  SPEND_SYSTEMS,
  defaultActionFor,
  type SpendGroup,
  type SpendLimit,
  type SpendTotals,
} from '../../../src/api/contract/index.ts';
import { parseDelimited } from '../../../src/lib/sheets/csv.ts';
import { SPEND_MOCK_DEFAULT_QUERY, spendMockReport } from '../../../src/mocks/spend.mock.ts';
import { REST_SERIES_KEY, costOf, groupRows, metricValue, timelineOf } from '../../../src/app/spend/chart-data.ts';
import { groupCsv } from '../../../src/app/spend/csv.ts';
import { SYSTEM_COPY, groupLabel } from '../../../src/app/spend/labels.ts';
import { draftOf, inputOf, patchOf } from '../../../src/app/spend/limit-draft.ts';
import { readSpendParams, withSpendParams } from '../../../src/app/spend/params.ts';
import { resolvePeriod } from '../../../src/app/spend/period.ts';

const totals = (fields: Partial<SpendTotals>): SpendTotals => ({
  calls: 1,
  failed: 0,
  parked: 0,
  costUsd: null,
  equivalentUsd: null,
  tokensIn: 0,
  tokensOut: 0,
  cacheRead: 0,
  cacheWrite: 0,
  unpricedCalls: 0,
  unpricedTokens: 0,
  ...fields,
});

describe('periods', () => {
  // A local noon, so the day is the same in every zone the suite runs in.
  const now = new Date(2026, 8, 30, 12, 0, 0).getTime();

  it('7 days is seven local days, by day, ending tomorrow at midnight', () => {
    const period = resolvePeriod('7d', now);
    expect(period.days).toBe(7);
    expect(period.bucket).toBe('day');
    expect(new Date(period.from).getDate()).toBe(24);
    expect(new Date(period.to).getTime()).toBe(new Date(2026, 9, 1).getTime());
  });

  it('today is by hour; this month runs to the first of the next', () => {
    expect(resolvePeriod('today', now)).toMatchObject({ bucket: 'hour', days: 1 });
    const month = resolvePeriod('month', now);
    expect(new Date(month.from).getTime()).toBe(new Date(2026, 8, 1).getTime());
    expect(new Date(month.to).getTime()).toBe(new Date(2026, 9, 1).getTime());
    expect(resolvePeriod('30d', now).days).toBe(30);
  });

  it('a custom range is inclusive; a backwards or broken one falls back to 7 days', () => {
    const custom = resolvePeriod('custom', now, '2026-09-01', '2026-09-03');
    expect(custom.days).toBe(3);
    expect(resolvePeriod('custom', now, '2026-09-03', '2026-09-01').days).toBe(7);
    expect(resolvePeriod('custom', now, 'nope', '2026-09-01').days).toBe(7);
    expect(resolvePeriod('custom', now, '2026-09-02', '2026-09-02')).toMatchObject({ days: 1, bucket: 'hour' });
  });
});

describe('URL state', () => {
  it('round-trips every param, and a session without its project is ignored', () => {
    const params = withSpendParams(new URLSearchParams(), {
      period: '30d',
      project: 'p1',
      session: 's1',
      system: 'auto-reviewer',
      model: 'm',
      account: 'a',
      metric: 'tokens',
      show: 'table',
      limit: 'new',
    });
    expect(readSpendParams(params)).toEqual({
      period: '30d',
      from: null,
      to: null,
      filters: { project: 'p1', session: 's1', system: 'auto-reviewer', model: 'm', account: 'a' },
      metric: 'tokens',
      show: 'table',
      limit: 'new',
    });
    const cleared = withSpendParams(params, { project: null });
    expect(cleared.has('session')).toBe(false);
    expect(readSpendParams(new URLSearchParams('session=s1')).filters).toEqual({});
  });

  it('drops values it does not know (a system no rule names, a period that is not one)', () => {
    const state = readSpendParams(new URLSearchParams('system=bogus&period=week&metric=x&show=y'));
    expect(state.filters.system).toBeUndefined();
    expect(state.period).toBeNull();
    expect(state.metric).toBe('cost');
    expect(state.show).toBe('charts');
  });
});

describe('figures', () => {
  it('a subscription group shows its equivalent, a billed one its billed cost, never mixed', () => {
    const t = totals({ costUsd: 2, equivalentUsd: 5 });
    expect(costOf(t, 'yes')).toBe(2);
    expect(costOf(t, 'mixed')).toBe(2);
    expect(costOf(t, 'no')).toBe(5);
    expect(costOf(totals({ costUsd: 2 }), 'no')).toBeNull();
  });

  it('an unpriced-only group keeps a null cost (never $0) and its unpriced count', () => {
    const group: SpendGroup = {
      key: 'm',
      label: 'm',
      billed: 'yes',
      totals: totals({ unpricedCalls: 3, unpricedTokens: 900, tokensIn: 800, tokensOut: 100 }),
    };
    const [row] = groupRows([group], (g) => g.label, 'cost');
    expect(row?.cost).toBeNull();
    expect(row?.unpricedCalls).toBe(3);
    expect(metricValue(group.totals, 'yes', 'tokens')).toBe(900);
  });

  it('the stacked series show the five largest and sum the rest as Other, per bucket', () => {
    const report = spendMockReport(SPEND_MOCK_DEFAULT_QUERY);
    expect(report.groups.length).toBeGreaterThan(6);
    const line = timelineOf(
      report,
      'tokens',
      (g) => g.key,
      (s) => s,
      'Other',
    );
    expect(line.series).toHaveLength(6);
    expect(line.series.at(-1)?.id).toBe(REST_SERIES_KEY);
    // Every bucket's series add up to the bucket's tokens over every system.
    line.buckets.forEach((bucket, index) => {
      const sum = line.series.reduce((total, series) => total + (series.values[index] ?? 0), 0);
      expect(sum).toBe(bucket.totals.tokensIn + bucket.totals.tokensOut);
    });
    const all = report.series.reduce(
      (sum, point) => sum + point.groups.reduce((s, g) => s + g.totals.tokensIn + g.totals.tokensOut, 0),
      0,
    );
    expect(all).toBe(report.totals.tokensIn + report.totals.tokensOut);
  });
});

describe('group CSV', () => {
  it('is the table rows, quoted, cost empty when unpriced, a formula defused', () => {
    const rows = [
      {
        key: 'a',
        label: 'Web, app',
        calls: 2,
        cost: 1.5,
        equivalent: false,
        tokens: 10,
        unpricedCalls: 0,
        unpricedTokens: 0,
      },
      {
        key: 'b',
        label: '=SUM(A1)',
        calls: 1,
        cost: null,
        equivalent: true,
        tokens: 4,
        unpricedCalls: 1,
        unpricedTokens: 4,
      },
    ];
    const csv = groupCsv(rows, {
      group: 'Name',
      calls: 'Calls',
      cost: 'Cost',
      billed: 'Billed',
      tokens: 'Tokens',
      unpricedCalls: 'Unpriced calls',
      unpricedTokens: 'Unpriced tokens',
    });
    expect(parseDelimited(csv, ',')).toEqual([
      ['Name', 'Calls', 'Cost', 'Billed', 'Tokens', 'Unpriced calls', 'Unpriced tokens'],
      ['Web, app', '2', '1.5', 'yes', '10', '0', '0'],
      ["'=SUM(A1)", '1', '', 'no', '4', '1', '4'],
    ]);
  });
});

describe('names', () => {
  it('every system names the copy key the contract gives it', () => {
    for (const system of SPEND_SYSTEMS) expect(SYSTEM_COPY[system.key]).toBe(system.labelKey);
  });

  it('an unmapped feature is Other by its key; the none group is named, not shown as ~none', () => {
    expect(groupLabel('system', { key: 'other:coding', label: 'other:coding' })).toBe('Other: coding');
    expect(groupLabel('project', { key: '~none', label: '~none' })).toBe('No project');
    expect(groupLabel('system', { key: 'auto-reviewer', label: 'auto-reviewer' })).toBe('Auto reviewer');
  });
});

describe('the limit editor', () => {
  const stored: SpendLimit = {
    id: 'l1',
    scopeKind: 'system',
    scopeId: 'auto-reviewer',
    amountUsd: 5,
    amountTokens: null,
    window: 'day',
    action: 'downgrade',
    warnPct: 80,
    includeEquivalent: false,
    enabled: true,
    resumeUntil: null,
    source: 'limit',
    createdBy: null,
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  };

  it('a new limit takes the scope’s default action when none is chosen', () => {
    const draft = { ...draftOf(null), scopeKind: 'system' as const, scopeId: 'auto-reviewer' };
    expect(inputOf(draft, 3).action).toBe('downgrade');
    expect(inputOf({ ...draft, scopeId: 'claude-code' }, 3).action).toBe(defaultActionFor('system', 'claude-code'));
    expect(inputOf({ ...draftOf(null), scopeKind: 'project', scopeId: 'p' }, 3).action).toBe('stop');
    expect(inputOf({ ...draft, action: 'warn' }, 3).action).toBe('warn');
  });

  it('a patch carries only what changed; switching to tokens nulls the dollars', () => {
    expect(patchOf(stored, draftOf(stored), 5)).toEqual({});
    expect(patchOf(stored, draftOf(stored), 8)).toEqual({ amountUsd: 8, amountTokens: null });
    expect(patchOf(stored, { ...draftOf(stored), unit: 'tokens' }, 1000)).toEqual({
      amountTokens: 1000,
      amountUsd: null,
    });
    expect(patchOf(stored, { ...draftOf(stored), enabled: false }, 5)).toEqual({ enabled: false });
  });
});
