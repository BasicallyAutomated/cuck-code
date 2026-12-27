/**
 * Locale-aware timestamps for the conversation list (Intl with the catalog locale; formatters are created once,
 * never per row). A timestamp from today shows its time; older ones show their date. The list also groups by
 * recency (today, the past week, earlier), in the user's local days. A message's own time is MessageFrame's
 * (packages/ui/src/Chat/format.ts).
 */
import { LOCALE } from '../../copy/index.ts';

const timeFormat = new Intl.DateTimeFormat(LOCALE, { timeStyle: 'short' });
const dateFormat = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium' });

function parse(iso: string): Date | null {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Short form for lists: the time today, the date otherwise. */
export function formatShortTimestamp(iso: string, now: Date = new Date()): string {
  const date = parse(iso);
  if (!date) return iso;
  return isSameDay(date, now) ? timeFormat.format(date) : dateFormat.format(date);
}

/** The conversation list's recency groups. */
export type RecencySection = 'today' | 'week' | 'earlier';

/** Days back (before today) that still count as "this week": the six days before today, today being the seventh. */
const WEEK_DAYS = 6;

/** Which recency group a timestamp falls in, by local calendar day: today, the six days before, or earlier. */
export function recencySection(iso: string, now: Date = new Date()): RecencySection {
  const date = parse(iso);
  if (!date) return 'earlier';
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (date >= today) return 'today';
  const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - WEEK_DAYS);
  return date >= weekStart ? 'week' : 'earlier';
}

/** A file size limit in whole megabytes (moved to the chat surface's files, shared with a chat on sessions). */
export { formatMegabytes } from '../../app/chat-surface/composer/use-attachments.ts';
