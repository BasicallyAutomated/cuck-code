/**
 * Placement and wording for the schedule views (TimeGrid, MonthGrid, AgendaList): which events touch a day, where
 * a timed event sits in its day, how overlapping events share a column, how events of a day or longer stack in the
 * all-day lane, and every time range written through Intl in the catalog's locale.
 *
 * Every value is a LOCAL wall-clock string (`YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`, see ScheduleEvent), and arithmetic
 * runs on them as if they were UTC (like lib/dates.ts), so no time zone or daylight-saving change can move an event.
 */
import { useEffect, useState } from 'react';
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';
import { LOCALE } from '../strings/locale.ts';
import type { IsoDate, IsoDateTime, ScheduleEvent } from '../types.ts';
import {
  addDays,
  firstDayOfWeek,
  monthGrid,
  parseIsoDate,
  startOfMonth,
  startOfWeek,
  toIsoDate,
  toIsoTime,
} from './dates.ts';

export const MINUTES_PER_DAY = 1_440;
const MS_PER_MINUTE = 60_000;
const DATE_TIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/;

/** A wall-clock value as minutes since 1970-01-01T00:00, or undefined when it is malformed. */
function toMinutes(value: string): number | undefined {
  const match = DATE_TIME.exec(value);
  const datePart = match?.[1] ?? value;
  const date = parseIsoDate(datePart);
  if (date === undefined) return undefined;
  const hour = match === null ? 0 : Number(match[2]);
  const minute = match === null ? 0 : Number(match[3]);
  if (hour > 23 || minute > 59) return undefined;
  return Date.UTC(date.year, date.month - 1, date.day, hour, minute) / MS_PER_MINUTE;
}

function fromMinutes(total: number): IsoDateTime {
  const date = new Date(total * MS_PER_MINUTE);
  const day = toIsoDate({ year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() });
  return `${day}T${toIsoTime(date.getUTCHours(), date.getUTCMinutes())}`;
}

/** The date part of a wall-clock value. */
export const dateOf = (value: string): IsoDate => value.slice(0, 10);

/** `date` at `minutes` after midnight (minutes may run past the day). */
export function dateTimeAt(date: IsoDate, minutes: number): IsoDateTime {
  return fromMinutes((toMinutes(date) ?? 0) + minutes);
}

/** The current local time as `YYYY-MM-DDTHH:mm`. */
export function localNow(now: Date = new Date()): IsoDateTime {
  const day = toIsoDate({ year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() });
  return `${day}T${toIsoTime(now.getHours(), now.getMinutes())}`;
}

/** `now` when given; otherwise the clock, re-read every minute (on the minute). */
export function useNow(now: IsoDateTime | undefined): IsoDateTime {
  const [clock, setClock] = useState(() => localNow());
  useEffect(() => {
    if (now !== undefined) return undefined;
    let timer: ReturnType<typeof setTimeout>;
    const tick = (): void => {
      setClock(localNow());
      timer = setTimeout(tick, MS_PER_MINUTE - (Date.now() % MS_PER_MINUTE));
    };
    timer = setTimeout(tick, MS_PER_MINUTE - (Date.now() % MS_PER_MINUTE));
    return () => {
      clearTimeout(timer);
    };
  }, [now]);
  return now ?? clock;
}

/** An event's span in wall-clock minutes; all-day events cover whole days. Undefined when malformed or empty. */
export function spanOf(event: ScheduleEvent): { readonly start: number; readonly end: number } | undefined {
  const start = toMinutes(event.allDay === true ? dateOf(event.start) : event.start);
  const end = toMinutes(event.allDay === true ? dateOf(event.end) : event.end);
  if (start === undefined || end === undefined || end <= start) return undefined;
  return { start, end };
}

/** All-day events, and timed ones of a whole day or more, go in the lane above the hours. */
export function isLaneEvent(event: ScheduleEvent): boolean {
  if (event.allDay === true) return true;
  const span = spanOf(event);
  return span !== undefined && span.end - span.start >= MINUTES_PER_DAY;
}

/** Does the event touch `date` (any part of it)? */
export function touchesDay(event: ScheduleEvent, date: IsoDate): boolean {
  const span = spanOf(event);
  const dayStart = toMinutes(date);
  if (span === undefined || dayStart === undefined) return false;
  return span.start < dayStart + MINUTES_PER_DAY && span.end > dayStart;
}

const byStart = (a: ScheduleEvent, b: ScheduleEvent): number => {
  const spanA = spanOf(a);
  const spanB = spanOf(b);
  if (spanA === undefined || spanB === undefined) return 0;
  // Lane events first, then by start, longer first, then by title for a stable order.
  const lane = Number(isLaneEvent(b)) - Number(isLaneEvent(a));
  return lane || spanA.start - spanB.start || spanB.end - spanA.end || a.title.localeCompare(b.title, LOCALE);
};

/** The events that touch `date`, all-day and long ones first, then by start. */
export function eventsOnDay(events: readonly ScheduleEvent[], date: IsoDate): ScheduleEvent[] {
  return events.filter((event) => touchesDay(event, date)).sort(byStart);
}

/* ── the time grid ─────────────────────────────────────────────────────────────────────────────────── */

/** One timed event's piece inside one day, placed in its overlap group. */
export interface PlacedSegment {
  readonly event: ScheduleEvent;
  /** Minutes after the day's midnight. */
  readonly start: number;
  readonly end: number;
  /** Which of the group's columns it takes, and how many there are. */
  readonly column: number;
  readonly columns: number;
  /** The event started before this day, or goes on after it. */
  readonly continuesBefore: boolean;
  readonly continuesAfter: boolean;
}

/**
 * The timed (non-lane) events of one day, cut to the day and laid out the usual way: overlapping events form a
 * group, each takes the first column free at its start, and the group's width is shared by its columns.
 */
export function layoutDay(events: readonly ScheduleEvent[], date: IsoDate): PlacedSegment[] {
  const dayStart = toMinutes(date);
  if (dayStart === undefined) return [];
  const pieces = events
    .filter((event) => !isLaneEvent(event) && touchesDay(event, date))
    .flatMap((event) => {
      const span = spanOf(event);
      if (span === undefined) return [];
      return [
        {
          event,
          start: Math.max(span.start - dayStart, 0),
          end: Math.min(span.end - dayStart, MINUTES_PER_DAY),
          continuesBefore: span.start < dayStart,
          continuesAfter: span.end > dayStart + MINUTES_PER_DAY,
        },
      ];
    })
    .sort((a, b) => a.start - b.start || b.end - a.end || a.event.title.localeCompare(b.event.title, LOCALE));

  const placed: PlacedSegment[] = [];
  let group: { piece: (typeof pieces)[number]; column: number }[] = [];
  let groupEnd = -1;
  let columnEnds: number[] = [];
  const flush = (): void => {
    const columns = columnEnds.length;
    for (const { piece, column } of group) placed.push({ ...piece, column, columns });
    group = [];
    columnEnds = [];
  };
  for (const piece of pieces) {
    if (piece.start >= groupEnd) flush();
    let column = columnEnds.findIndex((end) => end <= piece.start);
    if (column === -1) {
      column = columnEnds.length;
      columnEnds.push(piece.end);
    } else {
      columnEnds[column] = piece.end;
    }
    group.push({ piece, column });
    groupEnd = Math.max(groupEnd, piece.end);
  }
  flush();
  return placed;
}

/** One lane event across the shown days: its first and last column (inclusive) and its row in the lane. */
export interface LanePlacement {
  readonly event: ScheduleEvent;
  readonly first: number;
  readonly last: number;
  readonly row: number;
  readonly continuesBefore: boolean;
  readonly continuesAfter: boolean;
}

/** Lane events over `days`, each in the first row free across all its columns. */
export function layoutLane(events: readonly ScheduleEvent[], days: readonly IsoDate[]): LanePlacement[] {
  const rows: boolean[][] = [];
  const placements: LanePlacement[] = [];
  const lane = events.filter(isLaneEvent).sort(byStart);
  for (const event of lane) {
    const columns = days.flatMap((day, index) => (touchesDay(event, day) ? [index] : []));
    const first = columns[0];
    const last = columns.at(-1);
    if (first === undefined || last === undefined) continue;
    let row = rows.findIndex((taken) => columns.every((column) => taken[column] !== true));
    if (row === -1) {
      row = rows.length;
      rows.push([]);
    }
    const taken = rows[row] ?? [];
    for (const column of columns) taken[column] = true;
    rows[row] = taken;
    const firstDay = days[first] ?? '';
    const lastDay = days[last] ?? '';
    placements.push({
      event,
      first,
      last,
      row,
      continuesBefore: touchesDay(event, addDays(firstDay, -1)),
      continuesAfter: touchesDay(event, addDays(lastDay, 1)),
    });
  }
  return placements;
}

/* ── wording ───────────────────────────────────────────────────────────────────────────────────────── */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(key: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  let format = formatters.get(key);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(LOCALE, { timeZone: 'UTC', ...options });
    formatters.set(key, format);
  }
  return format;
}

const TIME: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };
const DAY: Intl.DateTimeFormatOptions = { weekday: 'long', month: 'long', day: 'numeric' };
const SHORT_DAY: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
const HOUR: Intl.DateTimeFormatOptions = { hour: 'numeric' };

const asDate = (minutes: number): Date => new Date(minutes * MS_PER_MINUTE);

/** "9:30 – 10:45 AM" (same day) or "Oct 14, 10:00 PM – Oct 15, 6:00 AM". */
export function formatTimeRange(start: IsoDateTime, end: IsoDateTime): string {
  const from = toMinutes(start);
  const to = toMinutes(end);
  if (from === undefined || to === undefined) return '';
  const sameDay = dateOf(start) === dateOf(end) || (to - from <= MINUTES_PER_DAY && end.endsWith('T00:00'));
  const options = sameDay ? TIME : { ...SHORT_DAY, ...TIME };
  return formatter(sameDay ? 'time' : 'day-time', options).formatRange(asDate(from), asDate(to));
}

/** "Tuesday, October 13, 1:30 – 2:30 PM": a timed range with its day(s), for accessible names. */
export function formatTimeRangeLong(start: IsoDateTime, end: IsoDateTime): string {
  const from = toMinutes(start);
  const to = toMinutes(end);
  if (from === undefined || to === undefined) return '';
  return formatter('long-range', { ...DAY, ...TIME }).formatRange(asDate(from), asDate(to));
}

/** "October 14 – 16" for an all-day event (its exclusive end made inclusive). */
export function formatDateSpan(start: IsoDate, endExclusive: IsoDate): string {
  const from = toMinutes(start);
  const last = toMinutes(addDays(endExclusive, -1));
  if (from === undefined || last === undefined) return '';
  const format = formatter('long-day', DAY);
  return last <= from ? format.format(asDate(from)) : format.formatRange(asDate(from), asDate(last));
}

/** "Tuesday, October 13". */
export function formatDayLong(date: IsoDate): string {
  const at = toMinutes(date);
  return at === undefined ? '' : formatter('long-day', DAY).format(asDate(at));
}

/** "Wed": a day column's heading. */
export function formatWeekdayShort(date: IsoDate): string {
  const at = toMinutes(date);
  return at === undefined ? '' : formatter('weekday', { weekday: 'short' }).format(asDate(at));
}

/** An hour label of the time grid: "9 AM" (en), "09" (de). */
export function formatHour(hour: number): string {
  return formatter('hour', HOUR).format(asDate(hour * 60));
}

/** What an event shows as its time: "All day", or its range. */
export function eventTimeText(event: ScheduleEvent): string {
  if (event.allDay === true) return t('ui.schedule.allDay');
  return formatTimeRange(event.start, event.end);
}

/** An event button's accessible name: title, when (Intl), and its detail. */
export function eventName(event: ScheduleEvent): CopyText {
  const time =
    event.allDay === true
      ? t('ui.schedule.allDayDates', { dates: formatDateSpan(dateOf(event.start), dateOf(event.end)) })
      : formatTimeRangeLong(event.start, event.end);
  return event.detail === undefined
    ? t('ui.schedule.event', { title: event.title, time })
    : t('ui.schedule.eventDetail', { title: event.title, time, detail: event.detail });
}

/** Today's date from a wall-clock "now". */
export const todayOf = (now: IsoDateTime): IsoDate => dateOf(now);

/** Minutes after midnight of a wall-clock value. */
export function minutesIntoDay(value: IsoDateTime): number {
  const total = toMinutes(value);
  const day = toMinutes(dateOf(value));
  return total === undefined || day === undefined ? 0 : total - day;
}

/* ── the days a view shows (exported for pages that drive the views) ───────────────────────────────── */

/** The seven days of the week holding `date`, from the locale's first day of the week. */
export function weekOf(date: IsoDate): IsoDate[] {
  const start = startOfWeek(date, firstDayOfWeek());
  return Array.from({ length: 7 }, (_, index) => addDays(start, index));
}

/** The 42 days (six weeks) a MonthGrid of `date`'s month shows. */
export function monthViewDays(date: IsoDate): IsoDate[] {
  return monthGrid(startOfMonth(date), firstDayOfWeek()).flat();
}

export { addDays, addMonths, startOfMonth, todayIso } from './dates.ts';
