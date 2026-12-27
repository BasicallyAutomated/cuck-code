/**
 * Locale-aware formatting for page copy parameters (counts, dates, lists), from the catalog's locale. No
 * separators or plural endings are hardcoded: Intl supplies them and the catalog holds one/other forms.
 */
import { LOCALE } from '../../copy/index.ts';

const pluralRules = new Intl.PluralRules(LOCALE);
const numberFormat = new Intl.NumberFormat(LOCALE);
const dateFormat = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium' });
const dateTimeFormat = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' });
const relativeFormat = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' });
const calendarDateFormat = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeZone: 'UTC' });
const listFormat = new Intl.ListFormat(LOCALE, { style: 'short', type: 'unit' });

/** Which catalog form a count takes (the catalog provides `one` and `other`). */
export function pluralForm(count: number): 'one' | 'other' {
  return pluralRules.select(count) === 'one' ? 'one' : 'other';
}

export const formatCount = (count: number): string => numberFormat.format(count);

/** A contract timestamp (ISO-8601) as a medium date; the raw value is returned if it does not parse. */
export function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateFormat.format(date);
}

/** A contract timestamp as a medium date and a short time (the exact moment behind a relative one). */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateTimeFormat.format(date);
}

const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
/** Past this many days a time ago reads as its date. */
const AGO_MAX_DAYS = 7;

/**
 * How long ago a contract timestamp was, in its largest whole unit, in the catalog's locale ("2 minutes ago",
 * "3 hours ago", "yesterday", "4 days ago"); under a minute (or a clock a little ahead) the caller's `justNow`; past a
 * week its date (`formatDate`), as is a value that does not parse.
 */
export function formatTimeAgo(iso: string, justNow: string, now: number = Date.now()): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return iso;
  const minutes = Math.floor((now - then) / MINUTE_MS);
  if (minutes < 1) return justNow;
  if (minutes < MINUTES_PER_HOUR) return relativeFormat.format(-minutes, 'minute');
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  if (hours < HOURS_PER_DAY) return relativeFormat.format(-hours, 'hour');
  const days = Math.floor(hours / HOURS_PER_DAY);
  return days <= AGO_MAX_DAYS ? relativeFormat.format(-days, 'day') : formatDate(iso);
}

/**
 * A contract calendar date (`YYYY-MM-DD`: no time, no zone) as a medium date, the same day in every time zone (read
 * and written in UTC; noon UTC would already be the next day from UTC+13 on). The raw value if it does not parse.
 */
export function formatCalendarDate(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(day.getTime()) ? date : calendarDateFormat.format(day);
}

export const formatList = (items: readonly string[]): string => listFormat.format(items);
