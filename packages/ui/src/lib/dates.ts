/**
 * Calendar-date and time-of-day helpers for the date and time fields: ISO strings in, ISO strings out, and every
 * user-facing form written and read through Intl in the catalog's locale (LOCALE).
 *
 * A date is an `IsoDate` (`YYYY-MM-DD`): no time and no zone, so "October 14" never shifts a day in another time
 * zone. Arithmetic runs on UTC midnights and every formatter pins `timeZone: 'UTC'` for the same reason. A time
 * is `HH:mm` on the 24-hour clock, the value of a native time input.
 */
import { LOCALE } from '../strings/locale.ts';
import type { IsoDate, IsoTime } from '../types.ts';

const MS_PER_DAY = 86_400_000;
const DAYS_PER_WEEK = 7;
const MONTHS_PER_YEAR = 12;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TIME = /^(\d{2}):(\d{2})$/;

export interface DateParts {
  readonly year: number;
  /** 1–12. */
  readonly month: number;
  readonly day: number;
}

const pad = (value: number, length = 2): string => String(value).padStart(length, '0');

/** The date as `YYYY-MM-DD`. */
export function toIsoDate({ year, month, day }: DateParts): IsoDate {
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

function toUtc({ year, month, day }: DateParts): Date {
  const date = new Date(Date.UTC(year, month - 1, day));
  // Date.UTC maps years 0–99 to 1900–1999.
  date.setUTCFullYear(year);
  return date;
}

function fromUtc(date: Date): DateParts {
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

/** The parts of a valid ISO date, or undefined (malformed, or a day the month does not have). */
export function parseIsoDate(value: string): DateParts | undefined {
  const match = ISO_DATE.exec(value);
  if (match === null) return undefined;
  const parts = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  return isValidDate(parts) ? parts : undefined;
}

function isValidDate(parts: DateParts): boolean {
  if (parts.month < 1 || parts.month > MONTHS_PER_YEAR || parts.day < 1) return false;
  return parts.day <= daysInMonth(parts.year, parts.month);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Days are compared as strings: ISO dates sort lexically. */
export function compareDates(a: IsoDate, b: IsoDate): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const parts = parseIsoDate(date);
  if (parts === undefined) return date;
  return toIsoDate(fromUtc(new Date(toUtc(parts).getTime() + days * MS_PER_DAY)));
}

/** Same day `months` later, clamped to the target month's length (Jan 31 + 1 month = Feb 28/29). */
export function addMonths(date: IsoDate, months: number): IsoDate {
  const parts = parseIsoDate(date);
  if (parts === undefined) return date;
  const index = parts.year * MONTHS_PER_YEAR + (parts.month - 1) + months;
  const year = Math.floor(index / MONTHS_PER_YEAR);
  const month = (index % MONTHS_PER_YEAR) + 1;
  return toIsoDate({ year, month, day: Math.min(parts.day, daysInMonth(year, month)) });
}

/** The first day of the date's month. */
export function startOfMonth(date: IsoDate): IsoDate {
  const parts = parseIsoDate(date);
  return parts === undefined ? date : toIsoDate({ ...parts, day: 1 });
}

/** Day of the week, 0 = Sunday … 6 = Saturday. */
export function dayOfWeek(date: IsoDate): number {
  const parts = parseIsoDate(date);
  return parts === undefined ? 0 : toUtc(parts).getUTCDay();
}

/** Today in the user's own time zone, as an ISO date. */
export function todayIso(now: Date = new Date()): IsoDate {
  return toIsoDate({ year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() });
}

/** Clamp to [min, max] (either bound optional). */
export function clampDate(date: IsoDate, min?: IsoDate, max?: IsoDate): IsoDate {
  if (min !== undefined && compareDates(date, min) < 0) return min;
  if (max !== undefined && compareDates(date, max) > 0) return max;
  return date;
}

/* ── week ─────────────────────────────────────────────────────────────────────────────────────────── */

interface WeekInfo {
  /** 1 = Monday … 7 = Sunday (Intl's numbering). */
  readonly firstDay: number;
}
interface LocaleWithWeekInfo {
  getWeekInfo?: () => WeekInfo;
  weekInfo?: WeekInfo;
}

/** Regions whose weeks start on Sunday (CLDR), for engines without Intl.Locale week info. */
const SUNDAY_FIRST: ReadonlySet<string> = new Set([
  'AG',
  'AS',
  'BD',
  'BR',
  'BS',
  'BT',
  'BW',
  'BZ',
  'CA',
  'CN',
  'CO',
  'DM',
  'DO',
  'ET',
  'GT',
  'GU',
  'HK',
  'HN',
  'ID',
  'IL',
  'IN',
  'JM',
  'JP',
  'KE',
  'KH',
  'KR',
  'LA',
  'MH',
  'MM',
  'MO',
  'MT',
  'MX',
  'MZ',
  'NI',
  'NP',
  'PA',
  'PE',
  'PH',
  'PK',
  'PR',
  'PT',
  'PY',
  'SA',
  'SG',
  'SV',
  'TH',
  'TT',
  'TW',
  'UM',
  'US',
  'VE',
  'VI',
  'WS',
  'YE',
  'ZA',
  'ZW',
]);

/**
 * The first day of the week for a locale, 0 = Sunday … 6 = Saturday: from Intl.Locale week info (getWeekInfo(),
 * or the older weekInfo getter), else from the locale's region (likely subtags fill it in: `en` → `US`), else
 * Monday (ISO 8601).
 */
export function firstDayOfWeek(locale: string = LOCALE): number {
  try {
    const intlLocale = new Intl.Locale(locale) as Intl.Locale & LocaleWithWeekInfo;
    const info = typeof intlLocale.getWeekInfo === 'function' ? intlLocale.getWeekInfo() : intlLocale.weekInfo;
    if (info !== undefined) return info.firstDay % DAYS_PER_WEEK;
    const region = intlLocale.maximize().region;
    return region !== undefined && SUNDAY_FIRST.has(region) ? 0 : 1;
  } catch {
    return 1;
  }
}

/** The six weeks (42 days) a month grid shows, starting on the locale's first day of the week. */
export function monthGrid(month: IsoDate, weekStart: number): IsoDate[][] {
  const first = startOfMonth(month);
  const offset = (dayOfWeek(first) - weekStart + DAYS_PER_WEEK) % DAYS_PER_WEEK;
  const start = addDays(first, -offset);
  return Array.from({ length: 6 }, (_, week) =>
    Array.from({ length: DAYS_PER_WEEK }, (_, day) => addDays(start, week * DAYS_PER_WEEK + day)),
  );
}

/** Start of the week holding `date`. */
export function startOfWeek(date: IsoDate, weekStart: number): IsoDate {
  return addDays(date, -((dayOfWeek(date) - weekStart + DAYS_PER_WEEK) % DAYS_PER_WEEK));
}

/* ── formatting ───────────────────────────────────────────────────────────────────────────────────── */

const formatters = new Map<string, Intl.DateTimeFormat>();

function dateFormatter(key: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  let format = formatters.get(key);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(LOCALE, { timeZone: 'UTC', ...options });
    formatters.set(key, format);
  }
  return format;
}

const STYLES = {
  /** What a date field shows: "Oct 14, 2026". */
  field: { year: 'numeric', month: 'short', day: 'numeric' },
  /** A day's accessible name in the grid: "Wednesday, October 14, 2026". */
  full: { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' },
  /** The calendar heading: "October 2026". */
  monthYear: { year: 'numeric', month: 'long' },
  /** A day cell: "14". */
  day: { day: 'numeric' },
  /** Column headers: "W" (shown) and "Wednesday" (its name). */
  weekdayNarrow: { weekday: 'narrow' },
  weekdayLong: { weekday: 'long' },
  /** Numeric, for reading the locale's field order: "10/14/2026". */
  numeric: { year: 'numeric', month: 'numeric', day: 'numeric' },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

export type DateStyle = keyof typeof STYLES;

export function formatDate(date: IsoDate, style: DateStyle = 'field'): string {
  const parts = parseIsoDate(date);
  return parts === undefined ? '' : dateFormatter(style, STYLES[style]).format(toUtc(parts));
}

/* ── parsing typed dates ──────────────────────────────────────────────────────────────────────────── */

type Field = 'year' | 'month' | 'day';

/** The order the locale writes numeric dates in (en: month, day, year; de: day, month, year). */
function numericOrder(): readonly Field[] {
  return dateFormatter('numeric', STYLES.numeric)
    .formatToParts(new Date(Date.UTC(2006, 10, 22)))
    .flatMap((part) => (part.type === 'year' || part.type === 'month' || part.type === 'day' ? [part.type] : []));
}

let monthNames: readonly (readonly string[])[] | undefined;

/** Long and short month names per month (index 0 = January), lower-cased, without trailing dots. */
function monthNameTable(): readonly (readonly string[])[] {
  monthNames ??= Array.from({ length: MONTHS_PER_YEAR }, (_, index) => {
    const date = new Date(Date.UTC(2006, index, 1));
    return (['long', 'short'] as const).map((width) =>
      dateFormatter(`month-${width}`, { month: width }).format(date).toLocaleLowerCase(LOCALE).replace(/\.$/, ''),
    );
  });
  return monthNames;
}

const MIN_MONTH_PREFIX = 3;

function monthFromWord(word: string): number | undefined {
  const lower = word.toLocaleLowerCase(LOCALE).replace(/\.$/, '');
  const table = monthNameTable();
  const exact = table.findIndex((names) => names.includes(lower));
  if (exact >= 0) return exact + 1;
  if (lower.length < MIN_MONTH_PREFIX) return undefined;
  const prefixed = table.findIndex((names) => names.some((name) => name.startsWith(lower)));
  return prefixed >= 0 ? prefixed + 1 : undefined;
}

const TWO_DIGIT_PIVOT = 100;
const CENTURY = 2000;

function fullYear(value: number, digits: number): number {
  return digits <= 2 && value < TWO_DIGIT_PIVOT ? CENTURY + value : value;
}

/**
 * Reads a date the way people type it, in the catalog's locale: the locale's numeric order ("10/14/2026",
 * "14.10.26"), ISO ("2026-10-14"), or with a month name ("Oct 14, 2026", "14 October 2026"). Two-digit years
 * are 20xx. Returns undefined when it is not a real date.
 */
export function parseDateInput(text: string): IsoDate | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  const iso = parseIsoDate(trimmed);
  if (iso !== undefined) return toIsoDate(iso);
  const tokens = trimmed.match(/\p{L}+\.?|\d+/gu) ?? [];
  const numbers = tokens.filter((token) => /^\d+$/.test(token));
  const words = tokens.filter((token) => !/^\d+$/.test(token));
  let parts: DateParts | undefined;
  if (words.length > 0) {
    // A month name: the remaining numbers are the day and the year (the year is the long one, or the last).
    const month = words.map(monthFromWord).find((value) => value !== undefined);
    if (month === undefined || numbers.length !== 2) return undefined;
    const [first = '', second = ''] = numbers;
    const yearFirst = first.length > 2;
    const [dayText, yearText] = yearFirst ? [second, first] : [first, second];
    parts = { year: fullYear(Number(yearText), yearText.length), month, day: Number(dayText) };
  } else {
    if (numbers.length !== 3) return undefined;
    const order = numericOrder();
    const values: Partial<Record<Field, number>> = {};
    let yearDigits = 4;
    order.forEach((field, index) => {
      const token = numbers[index] ?? '';
      values[field] = Number(token);
      if (field === 'year') yearDigits = token.length;
    });
    parts = {
      year: fullYear(values.year ?? 0, yearDigits),
      month: values.month ?? 0,
      day: values.day ?? 0,
    };
  }
  return isValidDate(parts) ? toIsoDate(parts) : undefined;
}

/* ── time of day ──────────────────────────────────────────────────────────────────────────────────── */

const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const HALF_DAY = 12;

export function parseIsoTime(value: string): { readonly hour: number; readonly minute: number } | undefined {
  const match = ISO_TIME.exec(value);
  if (match === null) return undefined;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour < HOURS_PER_DAY && minute < MINUTES_PER_HOUR ? { hour, minute } : undefined;
}

export function toIsoTime(hour: number, minute: number): IsoTime {
  return `${pad(hour)}:${pad(minute)}`;
}

/** Minutes after midnight. */
export function minutesOf(time: IsoTime): number {
  const parts = parseIsoTime(time);
  return parts === undefined ? 0 : parts.hour * MINUTES_PER_HOUR + parts.minute;
}

/** `minutes` later, wrapping around midnight. */
export function addMinutes(time: IsoTime, minutes: number): IsoTime {
  const total =
    (((minutesOf(time) + minutes) % (HOURS_PER_DAY * MINUTES_PER_HOUR)) + HOURS_PER_DAY * MINUTES_PER_HOUR) %
    (HOURS_PER_DAY * MINUTES_PER_HOUR);
  return toIsoTime(Math.floor(total / MINUTES_PER_HOUR), total % MINUTES_PER_HOUR);
}

const TIME_STYLE: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };

/** The time as the locale writes it: "2:30 PM" (en), "14:30" (de). */
export function formatTime(time: IsoTime): string {
  const parts = parseIsoTime(time);
  if (parts === undefined) return '';
  return dateFormatter('time', TIME_STYLE).format(new Date(Date.UTC(2006, 0, 1, parts.hour, parts.minute)));
}

let dayPeriods: { readonly am: string; readonly pm: string } | undefined;

/** The locale's AM and PM markers, lower-cased ("am"/"pm"; empty on 24-hour locales that write none). */
function dayPeriodMarkers(): { readonly am: string; readonly pm: string } {
  if (dayPeriods === undefined) {
    const format = dateFormatter('time-12', { ...TIME_STYLE, hour12: true });
    const marker = (hour: number): string =>
      (
        format.formatToParts(new Date(Date.UTC(2006, 0, 1, hour))).find((part) => part.type === 'dayPeriod')?.value ??
        ''
      ).toLocaleLowerCase(LOCALE);
    dayPeriods = { am: marker(9), pm: marker(21) };
  }
  return dayPeriods;
}

const stripDots = (value: string): string => value.replace(/[.\s]/g, '');

/**
 * Reads a typed time: "14:30", "2:30 pm", "2.30PM", "230p", "9" (9:00). AM/PM are the locale's markers (and their
 * first letter); without one the hour is on the 24-hour clock. Returns undefined when it is not a time.
 */
export function parseTimeInput(text: string): IsoTime | undefined {
  const lower = text.trim().toLocaleLowerCase(LOCALE);
  if (lower === '') return undefined;
  const digits = lower.match(/\d+/g) ?? [];
  const letters = stripDots(lower.replace(/[\d:]/g, ''));
  const { am, pm } = dayPeriodMarkers();
  const isMarker = (marker: string): boolean => {
    const bare = stripDots(marker);
    return bare !== '' && (letters === bare || letters === bare.charAt(0));
  };
  const period = letters === '' ? undefined : isMarker(pm) ? 'pm' : isMarker(am) ? 'am' : null;
  if (period === null) return undefined;
  let hour: number;
  let minute: number;
  if (digits.length === 1) {
    // "9", "930", "1430": the last two digits are minutes once there are more than two.
    const run = digits.join('');
    if (run.length > 4) return undefined;
    hour = Number(run.length > 2 ? run.slice(0, -2) : run);
    minute = run.length > 2 ? Number(run.slice(-2)) : 0;
  } else if (digits.length === 2) {
    hour = Number(digits[0]);
    minute = Number(digits[1]);
  } else {
    return undefined;
  }
  if (period !== undefined) {
    if (hour < 1 || hour > HALF_DAY) return undefined;
    hour = (hour % HALF_DAY) + (period === 'pm' ? HALF_DAY : 0);
  }
  if (hour >= HOURS_PER_DAY || minute >= MINUTES_PER_HOUR) return undefined;
  return toIsoTime(hour, minute);
}
