/**
 * The Spending tab's figures, from a SpendReport to what the UI library's charts and tables take. Pure (no React,
 * no copy): names come in through `labelOf`, so the same rows feed a chart, its table and its CSV, and the three
 * always agree.
 *
 *  - `cost` is BILLED cost. A group none of whose calls were billed (a subscription) shows its equivalent cost
 *    instead and says so (`equivalent`); the two are never added together.
 *  - `tokens` is input + output tokens of every call, priced or not.
 *  - An unpriced call is never $0: its count travels beside the figure (`unpricedCalls`).
 */
import {
  SPEND_NONE_KEY,
  systemOfGroupKey,
  type SpendBilled,
  type SpendGroup,
  type SpendReport,
  type SpendTotals,
} from '../../api/contract/index.ts';
import type { SpendMetric } from './params.ts';

/** The series a stacked chart shows by name (the chart slots are six): the largest five, then "Other". */
export const SPEND_TOP_SERIES = 5;
/** The key of the series that sums the rest. */
export const REST_SERIES_KEY = '~rest';
/** Past this many buckets, cost over time is an area chart instead of bars. */
export const SPEND_BAR_BUCKETS_MAX = 60;

export const tokensOf = (totals: SpendTotals): number => totals.tokensIn + totals.tokensOut;

/** The cost a group's figure shows: billed, or (a group with no billed call) its subscription equivalent. */
export function costOf(totals: SpendTotals, billed: SpendBilled): number | null {
  return billed === 'no' ? totals.equivalentUsd : totals.costUsd;
}

export function metricValue(totals: SpendTotals, billed: SpendBilled, metric: SpendMetric): number {
  return metric === 'tokens' ? tokensOf(totals) : (costOf(totals, billed) ?? 0);
}

export interface SpendRow {
  readonly key: string;
  readonly label: string;
  readonly calls: number;
  /** The cost the row shows (`costOf`); null when no call of it was priced. */
  readonly cost: number | null;
  /** True when `cost` is a subscription equivalent, not billed. */
  readonly equivalent: boolean;
  readonly tokens: number;
  readonly unpricedCalls: number;
  readonly unpricedTokens: number;
}

export function rowOf(group: SpendGroup, label: string): SpendRow {
  return {
    key: group.key,
    label,
    calls: group.totals.calls,
    cost: costOf(group.totals, group.billed),
    equivalent: group.billed === 'no',
    tokens: tokensOf(group.totals),
    unpricedCalls: group.totals.unpricedCalls,
    unpricedTokens: group.totals.unpricedTokens,
  };
}

/** One row per group, largest first by the metric (ties keep the server's order). */
export function groupRows(
  groups: readonly SpendGroup[],
  labelOf: (group: SpendGroup) => string,
  metric: SpendMetric,
): SpendRow[] {
  return groups
    .map((group, index) => ({ group, index, value: metricValue(group.totals, group.billed, metric) }))
    .sort((a, b) => b.value - a.value || a.index - b.index)
    .map(({ group }) => rowOf(group, labelOf(group)));
}

/** A chart part per row (a donut slice, a ranked bar). */
export const partsOf = (rows: readonly SpendRow[], metric: SpendMetric) =>
  rows.map((row) => ({
    id: row.key,
    label: row.label,
    value: metric === 'tokens' ? row.tokens : (row.cost ?? 0),
  }));

export interface SpendTimeline {
  /** One category per bucket, formatted. */
  readonly categories: readonly string[];
  /** One series per shown group (the largest `SPEND_TOP_SERIES`), then the rest as one. */
  readonly series: readonly { readonly id: string; readonly label: string; readonly values: readonly number[] }[];
  /** Per bucket: its start, and its totals summed over every group. */
  readonly buckets: readonly { readonly start: string; readonly label: string; readonly totals: SpendTotals }[];
}

const ZERO: SpendTotals = {
  calls: 0,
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
};

const addNullable = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : a + b);

/** Two totals summed (a figure stays null only when neither side has one). */
export function addTotals(a: SpendTotals, b: SpendTotals): SpendTotals {
  return {
    calls: a.calls + b.calls,
    failed: a.failed + b.failed,
    parked: a.parked + b.parked,
    costUsd: addNullable(a.costUsd, b.costUsd),
    equivalentUsd: addNullable(a.equivalentUsd, b.equivalentUsd),
    tokensIn: a.tokensIn + b.tokensIn,
    tokensOut: a.tokensOut + b.tokensOut,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    unpricedCalls: a.unpricedCalls + b.unpricedCalls,
    unpricedTokens: a.unpricedTokens + b.unpricedTokens,
  };
}

/**
 * Cost or tokens over time, stacked by the report's groups: the largest `top` groups by name, the rest summed as
 * `REST_SERIES_KEY` (named `restLabel`), and nothing for a period with no calls.
 */
export function timelineOf(
  report: SpendReport,
  metric: SpendMetric,
  labelOf: (group: SpendGroup) => string,
  bucketLabel: (start: string) => string,
  restLabel: string,
  top = SPEND_TOP_SERIES,
): SpendTimeline {
  const ranked = groupRows(report.groups, labelOf, metric);
  const billedOf = new Map(report.groups.map((group) => [group.key, group.billed]));
  const shown = ranked.slice(0, ranked.length > top + 1 ? top : top + 1);
  const shownKeys = new Set(shown.map((row) => row.key));
  const hasRest = ranked.length > shown.length;
  const value = (key: string, totals: SpendTotals) => metricValue(totals, billedOf.get(key) ?? 'yes', metric);
  const series = [
    ...shown.map((row) => ({
      id: row.key,
      label: row.label,
      values: report.series.map((point) =>
        point.groups
          .filter((group) => group.key === row.key)
          .reduce((sum, group) => sum + value(group.key, group.totals), 0),
      ),
    })),
    ...(hasRest
      ? [
          {
            id: REST_SERIES_KEY,
            label: restLabel,
            values: report.series.map((point) =>
              point.groups
                .filter((group) => !shownKeys.has(group.key))
                .reduce((sum, group) => sum + value(group.key, group.totals), 0),
            ),
          },
        ]
      : []),
  ];
  const buckets = report.series.map((point) => ({
    start: point.start,
    label: bucketLabel(point.start),
    totals: point.groups.reduce((sum, group) => addTotals(sum, group.totals), ZERO),
  }));
  return { categories: buckets.map((bucket) => bucket.label), series, buckets };
}

/** Whether a group is the "none" group (no project, no session, no model, no account). */
export const isNoneKey = (key: string): boolean => key === SPEND_NONE_KEY;

/** The system a system-grouped key names (`other:<feature>` is Other), or null for any other key. */
export const systemKeyOf = systemOfGroupKey;
