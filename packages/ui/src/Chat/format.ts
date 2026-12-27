/**
 * Formatting shared by the chat kit, all from the catalog's locale (Intl; formatters are created once, never per
 * row), so no part of the kit builds a number, unit, time or list string by hand: file sizes and kinds,
 * percentages, source domains, message times, day separators, relative times, media clocks and name lists.
 * Times and days are read in the user's own time zone, by calendar day.
 */
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';
import { LOCALE } from '../strings/locale.ts';
import type { ChatPartStatus, IconName } from '../types.ts';
import { formatCount, pluralForm } from '../lib/count.ts';

export { formatCount, pluralForm };

const BYTE_UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;
const KILO = 1000;

const byteFormats = new Map<string, Intl.NumberFormat>();
function byteFormat(unit: (typeof BYTE_UNITS)[number]): Intl.NumberFormat {
  let format = byteFormats.get(unit);
  if (format === undefined) {
    format = new Intl.NumberFormat(LOCALE, {
      style: 'unit',
      unit,
      unitDisplay: unit === 'byte' ? 'long' : 'short',
      maximumFractionDigits: 1,
    });
    byteFormats.set(unit, format);
  }
  return format;
}

/** A file size in the largest unit that keeps it readable (decimal units, like the platforms' file managers). */
export function formatBytes(bytes: number): string {
  let value = Math.max(0, bytes);
  let index = 0;
  while (value >= KILO && index < BYTE_UNITS.length - 1) {
    value /= KILO;
    index += 1;
  }
  return byteFormat(BYTE_UNITS[index] ?? 'byte').format(value);
}

const percentFormat = new Intl.NumberFormat(LOCALE, { style: 'percent', maximumFractionDigits: 0 });

/** A fraction (0–1) as a whole percentage. */
export const formatPercent = (fraction: number): string => percentFormat.format(Math.min(1, Math.max(0, fraction)));

export type FileKind =
  | 'image'
  | 'pdf'
  | 'text'
  | 'audio'
  | 'video'
  | 'archive'
  | 'code'
  | 'file'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'model';

const ARCHIVE = /(zip|x-tar|gzip|x-7z|x-rar|x-bzip)/;
/** Office formats (their MIME types say "xml", so they are matched before code). */
const SPREADSHEET = /(spreadsheetml|ms-excel|opendocument\.spreadsheet|text\/csv)/;
const PRESENTATION = /(presentationml|ms-powerpoint|opendocument\.presentation)/;
const DOCUMENT = /(wordprocessingml|msword|opendocument\.text|rtf)/;
const CODE = /(json|javascript|typescript|xml|x-python|x-sh|x-yaml|yaml|x-toml|css|html)/;

/** The kind of a file from its MIME type (what the icon and the "PDF · 2 MB" line say). */
export function fileKind(mimeType: string): FileKind {
  const type = mimeType.toLowerCase();
  if (type.startsWith('image/')) return 'image';
  if (type === 'application/pdf') return 'pdf';
  if (type.startsWith('audio/')) return 'audio';
  if (type.startsWith('video/')) return 'video';
  if (type.startsWith('model/')) return 'model';
  if (ARCHIVE.test(type)) return 'archive';
  if (SPREADSHEET.test(type)) return 'spreadsheet';
  if (PRESENTATION.test(type)) return 'presentation';
  if (DOCUMENT.test(type)) return 'document';
  if (CODE.test(type)) return 'code';
  if (type.startsWith('text/')) return 'text';
  return 'file';
}

const KIND_ICONS: Readonly<Record<FileKind, IconName>> = {
  image: 'image',
  pdf: 'document',
  text: 'document',
  audio: 'file',
  video: 'file',
  archive: 'file',
  code: 'document',
  file: 'file',
  document: 'document',
  spreadsheet: 'document',
  presentation: 'document',
  model: 'model3d',
};

export const fileKindIcon = (kind: FileKind): IconName => KIND_ICONS[kind];

export const fileKindLabel = (kind: FileKind): CopyText => t(`ui.attachment.kinds.${kind}`);

/** "PDF · 2.4 MB": the kind and size of a file, joined by the catalog's separator. */
export function fileDetails(mimeType: string, sizeBytes: number): string {
  return `${fileKindLabel(fileKind(mimeType))}${t('ui.attachment.separator')}${formatBytes(sizeBytes)}`;
}

/** The host a source lives on, without a leading "www." (the URL itself when it does not parse). */
export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** The first letter of a source's domain, standing in for a missing favicon. */
export function initialOf(url: string): string {
  const [first = '?'] = domainOf(url);
  return first.toLocaleUpperCase(LOCALE);
}

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;

/** "Thought for 12 seconds" / "Thought for 2 minutes"; a bare label when the duration is unknown. */
export function thinkingSummary(status: ChatPartStatus, durationMs: number | undefined, elapsedMs?: number): CopyText {
  if (status === 'streaming')
    return elapsedMs === undefined
      ? t('ui.thinkingBlock.streaming')
      : t('ui.thinkingBlock.streamingFor', { elapsed: formatClock(elapsedMs / MS_PER_SECOND) });
  if (status === 'stopped') return t('ui.thinkingBlock.stopped');
  if (durationMs === undefined) return t('ui.thinkingBlock.complete');
  const seconds = Math.max(1, Math.round(durationMs / MS_PER_SECOND));
  if (seconds < SECONDS_PER_MINUTE) {
    return t(`ui.thinkingBlock.seconds.${pluralForm(seconds)}`, { count: formatCount(seconds) });
  }
  const minutes = Math.round(seconds / SECONDS_PER_MINUTE);
  return t(`ui.thinkingBlock.minutes.${pluralForm(minutes)}`, { count: formatCount(minutes) });
}

const JSON_INDENT = 2;

/** JSON pretty-printed for reading; anything else as it came. */
export function prettyJson(text: string): { readonly code: string; readonly json: boolean } {
  try {
    return { code: JSON.stringify(JSON.parse(text), null, JSON_INDENT), json: true };
  } catch {
    return { code: text, json: false };
  }
}

const timeFormat = new Intl.DateTimeFormat(LOCALE, { timeStyle: 'short' });
const dateTimeFormat = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' });
const weekdayFormat = new Intl.DateTimeFormat(LOCALE, { weekday: 'long' });
const dayFormat = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', month: 'long', day: 'numeric' });
const dayYearFormat = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'full' });
const relativeDay = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' });
const relativeTime = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto', style: 'short' });
const numberFormat = new Intl.NumberFormat(LOCALE);
const listFormat = new Intl.ListFormat(LOCALE, { style: 'long', type: 'conjunction' });

const MS_PER_DAY = 86_400_000;
/** Days before today that are named by their weekday ("Monday"); older days show their date. */
const WEEKDAY_SPAN = 6;

function parse(iso: string): Date | null {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Calendar days from `now`'s day back to `date`'s day (0 = the same day), in local time. */
function daysBefore(date: Date, now: Date): number {
  const start = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((today - start) / MS_PER_DAY);
}

/** The first letter in the locale's upper case: Intl's relative words are lower case mid-sentence ("today"). */
function sentenceCase(text: string): string {
  const [first = '', ...rest] = text;
  return first.toLocaleUpperCase(LOCALE) + rest.join('');
}

/** A message's time: the time today, the date and time before today. */
export function formatMessageTime(iso: string, now: Date = new Date()): string {
  const date = parse(iso);
  if (!date) return iso;
  return daysBefore(date, now) === 0 ? timeFormat.format(date) : dateTimeFormat.format(date);
}

/** A day separator's words: "Today", "Yesterday", a weekday within the past week, else the date. */
export function formatDay(iso: string, now: Date = new Date()): string {
  const date = parse(iso);
  if (!date) return iso;
  const days = daysBefore(date, now);
  if (days === 0 || days === 1) return sentenceCase(relativeDay.format(-days, 'day'));
  if (days > 1 && days <= WEEKDAY_SPAN) return weekdayFormat.format(date);
  return date.getFullYear() === now.getFullYear() ? dayFormat.format(date) : dayYearFormat.format(date);
}

/** How long ago, in the largest whole unit: "now", "5 min. ago", "3 hr. ago", "yesterday", "4 days ago". */
export function formatTimeAgo(iso: string, now: Date = new Date()): string {
  const date = parse(iso);
  if (!date) return iso;
  const seconds = Math.round((date.getTime() - now.getTime()) / 1000);
  const minutes = Math.round(seconds / 60);
  if (Math.abs(minutes) < 1) return relativeTime.format(0, 'second');
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 1) return relativeTime.format(minutes, 'minute');
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 1) return relativeTime.format(hours, 'hour');
  return relativeTime.format(days, 'day');
}

/** A media position in seconds as m:ss (or h:mm:ss), digits from the locale. */
export function formatClock(totalSeconds: number): string {
  const whole = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const seconds = whole % 60;
  const two = (value: number): string => numberFormat.format(value).padStart(2, numberFormat.format(0));
  return hours > 0
    ? `${numberFormat.format(hours)}:${two(minutes)}:${two(seconds)}`
    : `${numberFormat.format(minutes)}:${two(seconds)}`;
}

/** "Robin, Sam and you": a list of names joined by the locale's own words. */
export const formatNames = (names: readonly string[]): string => listFormat.format(names);

const unitListFormat = new Intl.ListFormat(LOCALE, { style: 'short', type: 'unit' });

/** "Sam Rivera, speaking, muted": facts about one thing, listed by the locale's own separators (no "and"). */
export const formatFacts = (facts: readonly string[]): string => unitListFormat.format(facts);
