/**
 * The spend report's fold (src/api/contract/spend.ts › SpendReport), one pure function for the engine and the mock:
 * rows already summed per UTC slot (an hour, or a quarter hour for a zone whose offset is not whole hours) go in,
 * the report's totals, groups and local-time buckets come out. The engine sums its ledger in SQL
 * (server/features/ledger/report.ts); the mock folds its sample calls one by one (src/mocks/spend.mock.ts).
 *
 *  - Buckets are the viewer's local hours or days in `tz`: a daylight-saving day has 23 or 25 hours, and the hour a
 *    fall-back repeats is two buckets (the offset is part of an hour's key), never one of two hours.
 *  - Billed cost and subscription-equivalent cost never mix; a call with no price is counted apart, never as $0, and
 *    a figure with no priced call behind it is null.
 *  - The system of a row is `systemOf` (src/api/contract/spend-systems.ts); the system filter applies here.
 */
import {
  SPEND_NONE_KEY,
  otherGroupKey,
  systemOf,
  type LedgerOutcome,
  type SpendBilled,
  type SpendBucket,
  type SpendGroup,
  type SpendGroupBy,
  type SpendReport,
  type SpendSeriesPoint,
  type SpendSystemKey,
  type SpendTotals,
} from '../api/contract/index.ts';

/** One slot's sum for one combination of the columns the fold reads. */
export interface SpendSlotRow {
  /** The slot's start (UTC, ms since the epoch): a whole hour, or a quarter hour (`slotMinutesFor`). */
  readonly slotStart: number;
  readonly role: string | null;
  readonly feature: string | null;
  readonly reportedBy: string | null;
  readonly billed: boolean;
  readonly outcome: LedgerOutcome;
  /** The grouped column's value for `project` / `session` / `model` / `account` (unused for the others). */
  readonly dimension: string | null;
  readonly calls: number;
  /** Calls with a price, and the sum of their cost. */
  readonly pricedCalls: number;
  readonly costUsd: number;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  /** Input + output tokens of the calls with no price (counted for `ok` rows only: `add`). */
  readonly unpricedTokens: number;
}

export interface SpendFoldInput {
  readonly rows: readonly SpendSlotRow[];
  readonly from: string;
  readonly to: string;
  readonly tz: string;
  readonly bucket: SpendBucket;
  readonly groupBy: SpendGroupBy;
  readonly system?: SpendSystemKey;
  /** A group's name (a project's, a session's, an account's label); absent: the key itself. */
  readonly labelOf?: (key: string) => string | undefined;
  /** The slot length the rows were summed by (`slotMinutesFor`). */
  readonly slotMinutes: number;
}

const MINUTE_MS = 60_000;

// ── Local time ──────────────────────────────────────────────────────────────────────────────────────

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(tz: string): Intl.DateTimeFormat {
  let formatter = formatters.get(tz);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'longOffset',
    });
    formatters.set(tz, formatter);
  }
  return formatter;
}

export interface LocalParts {
  readonly day: string;
  readonly hour: string;
  /** Minutes east of UTC. */
  readonly offsetMinutes: number;
}

/** The local day (`YYYY-MM-DD`), hour (`HH`) and offset of an instant in `tz`. */
export function localParts(ms: number, tz: string): LocalParts {
  const parts = formatterFor(tz).formatToParts(ms);
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((each) => each.type === type)?.value ?? '';
  return {
    day: `${part('year')}-${part('month')}-${part('day')}`,
    hour: part('hour'),
    offsetMinutes: offsetOf(part('timeZoneName')),
  };
}

/** `GMT`, `GMT-05:00`, `GMT+05:45` → minutes east of UTC. */
function offsetOf(name: string): number {
  const match = /^GMT(?:([+-])(\d{1,2})(?::?(\d{2}))?)?$/.exec(name);
  if (match === null) return 0;
  const sign = match[1] === '-' ? -1 : 1;
  return sign * (Number(match[2] ?? '0') * 60 + Number(match[3] ?? '0'));
}

/**
 * The slot the rows must be summed by for `tz` over the period: an hour when every offset in it is whole hours,
 * else a quarter hour (India, Nepal, Newfoundland: an hour of UTC would straddle two local days).
 */
export function slotMinutesFor(from: string, to: string, tz: string): 60 | 15 {
  const start = Date.parse(from);
  const end = Date.parse(to);
  const step = 6 * 60 * MINUTE_MS;
  for (let at = start; at <= end + step; at += step) {
    if (localParts(Math.min(at, end), tz).offsetMinutes % 60 !== 0) return 15;
  }
  return 60;
}

const bucketKey = (ms: number, tz: string, bucket: SpendBucket): string => {
  const local = localParts(ms, tz);
  return bucket === 'day' ? local.day : `${local.day}T${local.hour}${String(local.offsetMinutes)}`;
};

const floorTo = (ms: number, slotMinutes: number): number =>
  Math.floor(ms / (slotMinutes * MINUTE_MS)) * slotMinutes * MINUTE_MS;

/** Every bucket of the period, oldest first: its key and start (the first instant of it inside the period). */
export function bucketsOf(
  from: string,
  to: string,
  tz: string,
  bucket: SpendBucket,
  slotMinutes: number,
): { readonly key: string; readonly start: number }[] {
  const start = Date.parse(from);
  const end = Date.parse(to);
  const out: { key: string; start: number }[] = [];
  let last: string | null = null;
  for (let at = floorTo(start, slotMinutes); at < end; at += slotMinutes * MINUTE_MS) {
    const key = bucketKey(at, tz, bucket);
    if (key === last) continue;
    out.push({ key, start: Math.max(at, start) });
    last = key;
  }
  return out;
}

// ── Totals ──────────────────────────────────────────────────────────────────────────────────────────

interface Acc {
  calls: number;
  failed: number;
  parked: number;
  billedPriced: number;
  billedUsd: number;
  unbilledPriced: number;
  unbilledUsd: number;
  billedCalls: number;
  unbilledCalls: number;
  tokensIn: number;
  tokensOut: number;
  cacheRead: number;
  cacheWrite: number;
  unpricedCalls: number;
  unpricedTokens: number;
}

const emptyAcc = (): Acc => ({
  calls: 0,
  failed: 0,
  parked: 0,
  billedPriced: 0,
  billedUsd: 0,
  unbilledPriced: 0,
  unbilledUsd: 0,
  billedCalls: 0,
  unbilledCalls: 0,
  tokensIn: 0,
  tokensOut: 0,
  cacheRead: 0,
  cacheWrite: 0,
  unpricedCalls: 0,
  unpricedTokens: 0,
});

function add(acc: Acc, row: SpendSlotRow): void {
  acc.calls += row.calls;
  if (row.outcome === 'failed') acc.failed += row.calls;
  if (row.outcome === 'parked') acc.parked += row.calls;
  if (row.billed) {
    acc.billedCalls += row.calls;
    acc.billedPriced += row.pricedCalls;
    acc.billedUsd += row.costUsd;
  } else {
    acc.unbilledCalls += row.calls;
    acc.unbilledPriced += row.pricedCalls;
    acc.unbilledUsd += row.costUsd;
  }
  acc.tokensIn += row.tokensIn;
  acc.tokensOut += row.tokensOut;
  acc.cacheRead += row.cacheRead;
  acc.cacheWrite += row.cacheWrite;
  // A call "had no price" only when it ran: a parked call sent nothing and a failed one is counted as failed (the same
  // rule as a limit's "+N unpriced calls not counted", server/features/spend-limits/totals.ts).
  if (row.outcome === 'ok') {
    acc.unpricedCalls += row.calls - row.pricedCalls;
    acc.unpricedTokens += row.unpricedTokens;
  }
}

const money = (value: number): number => Math.round(value * 1e6) / 1e6;

export function totalsOf(acc: Acc): SpendTotals {
  return {
    calls: acc.calls,
    failed: acc.failed,
    parked: acc.parked,
    costUsd: acc.billedPriced === 0 ? null : money(acc.billedUsd),
    equivalentUsd: acc.unbilledPriced === 0 ? null : money(acc.unbilledUsd),
    tokensIn: acc.tokensIn,
    tokensOut: acc.tokensOut,
    cacheRead: acc.cacheRead,
    cacheWrite: acc.cacheWrite,
    unpricedCalls: acc.unpricedCalls,
    unpricedTokens: acc.unpricedTokens,
  };
}

const billedOf = (acc: Acc): SpendBilled => (acc.unbilledCalls === 0 ? 'yes' : acc.billedCalls === 0 ? 'no' : 'mixed');

/** The group a row counts in for `groupBy`. */
export function groupKeyOf(row: SpendSlotRow, groupBy: SpendGroupBy): string {
  switch (groupBy) {
    case 'system': {
      const system = systemOf(row.role, row.feature, row.reportedBy);
      return system === 'other' ? otherGroupKey(row.feature) : system;
    }
    case 'role':
      return row.role ?? SPEND_NONE_KEY;
    case 'feature':
      return row.feature ?? SPEND_NONE_KEY;
    case 'project':
    case 'session':
    case 'model':
    case 'account':
      return row.dimension ?? SPEND_NONE_KEY;
  }
}

const tokensOf = (totals: SpendTotals): number =>
  totals.tokensIn + totals.tokensOut + totals.cacheRead + totals.cacheWrite;

/** Largest first: billed cost, then equivalent cost, then tokens; the key breaks a tie. */
function byLargest(a: SpendGroup, b: SpendGroup): number {
  return (
    (b.totals.costUsd ?? -1) - (a.totals.costUsd ?? -1) ||
    (b.totals.equivalentUsd ?? -1) - (a.totals.equivalentUsd ?? -1) ||
    tokensOf(b.totals) - tokensOf(a.totals) ||
    a.key.localeCompare(b.key)
  );
}

export function foldSpendReport(input: SpendFoldInput): SpendReport {
  const rows =
    input.system === undefined
      ? input.rows
      : input.rows.filter((row) => systemOf(row.role, row.feature, row.reportedBy) === input.system);
  const buckets = bucketsOf(input.from, input.to, input.tz, input.bucket, input.slotMinutes);
  const bucketIndex = new Map(buckets.map((bucket, index) => [bucket.key, index]));
  const total = emptyAcc();
  const groups = new Map<string, Acc>();
  const series = buckets.map(() => new Map<string, Acc>());
  const keyCache = new Map<number, number | undefined>();
  for (const row of rows) {
    add(total, row);
    const key = groupKeyOf(row, input.groupBy);
    const group = groups.get(key) ?? emptyAcc();
    add(group, row);
    groups.set(key, group);
    let index = keyCache.get(row.slotStart);
    if (!keyCache.has(row.slotStart)) {
      index = bucketIndex.get(bucketKey(row.slotStart, input.tz, input.bucket));
      keyCache.set(row.slotStart, index);
    }
    const point = index === undefined ? undefined : series[index];
    if (point === undefined) continue;
    const acc = point.get(key) ?? emptyAcc();
    add(acc, row);
    point.set(key, acc);
  }
  const labelOf = (key: string): string => {
    if (key.startsWith('other:')) return key.slice('other:'.length);
    return input.labelOf?.(key) ?? (key === SPEND_NONE_KEY ? '' : key);
  };
  const groupList: SpendGroup[] = [...groups.entries()]
    .map(([key, acc]) => ({ key, label: labelOf(key), totals: totalsOf(acc), billed: billedOf(acc) }))
    .sort(byLargest);
  const order = new Map(groupList.map((group, index) => [group.key, index]));
  const points: SpendSeriesPoint[] = buckets.map((bucket, index) => ({
    start: new Date(bucket.start).toISOString(),
    groups: [...(series[index] ?? new Map<string, Acc>()).entries()]
      .map(([key, acc]) => ({ key, totals: totalsOf(acc) }))
      .sort((a, b) => (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0)),
  }));
  return {
    period: {
      from: new Date(Date.parse(input.from)).toISOString(),
      to: new Date(Date.parse(input.to)).toISOString(),
      tz: input.tz,
      bucket: input.bucket,
    },
    totals: totalsOf(total),
    groups: groupList,
    series: points,
  };
}
