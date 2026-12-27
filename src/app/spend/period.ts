/**
 * The Spending tab's periods (Today, 7 days, 30 days, This month, Custom) as the report's half-open instants, in
 * the viewer's own time zone: a day starts at local midnight, so a daylight-saving day is 23 or 25 hours and the
 * server's buckets (src/lib/spend-fold.ts) line up with what the viewer calls a day. Pure: `now` is passed in.
 */
import { SPEND_REPORT_MAX_DAYS, type SpendBucket } from '../../api/contract/index.ts';

export const SPEND_PERIODS = ['today', '7d', '30d', 'month', 'custom'] as const;
export type SpendPeriod = (typeof SPEND_PERIODS)[number];
export const DEFAULT_SPEND_PERIOD: SpendPeriod = '7d';

export const isSpendPeriod = (value: string | null): value is SpendPeriod =>
  value !== null && (SPEND_PERIODS as readonly string[]).includes(value);

/** A calendar date `YYYY-MM-DD`. */
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface ResolvedPeriod {
  readonly from: string;
  readonly to: string;
  readonly bucket: SpendBucket;
  /** The number of local days the period spans. */
  readonly days: number;
}

/** The viewer's IANA zone (the report's `tz`); `UTC` where the platform names none. */
export function viewerTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
}

const localMidnight = (year: number, month: number, day: number): Date => new Date(year, month, day);

function parseDate(value: string | null): Date | null {
  const match = value === null ? null : DATE.exec(value);
  if (match === null) return null;
  const date = localMidnight(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** A local date as `YYYY-MM-DD` (what the custom range keeps in the URL). */
export function toIsoDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const addDays = (date: Date, days: number): Date =>
  localMidnight(date.getFullYear(), date.getMonth(), date.getDate() + days);

const daysBetween = (from: Date, to: Date): number =>
  Math.round(
    (Date.UTC(to.getFullYear(), to.getMonth(), to.getDate()) -
      Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())) /
      86_400_000,
  );

/**
 * The period's instants. `customFrom`/`customTo` are inclusive local dates (`YYYY-MM-DD`); a custom range that does
 * not parse, runs backwards or is longer than the report allows falls back to the default period.
 */
export function resolvePeriod(
  period: SpendPeriod,
  now: number,
  customFrom: string | null = null,
  customTo: string | null = null,
): ResolvedPeriod {
  const today = new Date(now);
  const start = localMidnight(today.getFullYear(), today.getMonth(), today.getDate());
  const range = (from: Date, toExclusive: Date): ResolvedPeriod => {
    const days = daysBetween(from, toExclusive);
    return {
      from: from.toISOString(),
      to: toExclusive.toISOString(),
      bucket: days <= 1 ? 'hour' : 'day',
      days,
    };
  };
  switch (period) {
    case 'today':
      return range(start, addDays(start, 1));
    case '7d':
      return range(addDays(start, -6), addDays(start, 1));
    case '30d':
      return range(addDays(start, -29), addDays(start, 1));
    case 'month':
      return range(
        localMidnight(start.getFullYear(), start.getMonth(), 1),
        localMidnight(start.getFullYear(), start.getMonth() + 1, 1),
      );
    case 'custom': {
      const from = parseDate(customFrom);
      const to = parseDate(customTo);
      if (from === null || to === null || to < from) return resolvePeriod(DEFAULT_SPEND_PERIOD, now);
      const end = addDays(to, 1);
      if (daysBetween(from, end) > SPEND_REPORT_MAX_DAYS) return resolvePeriod(DEFAULT_SPEND_PERIOD, now);
      return range(from, end);
    }
  }
}
