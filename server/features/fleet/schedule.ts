/**
 * Reservations with schedules (DESIGN.md § Resource reservations › Schedules; ledger A3.8): a machine's budget can
 * vary by time of day — 25% while its owner works, 90% at night. A schedule is an ordered list of windows in ONE
 * time zone (the business's, set where the schedule is edited); the first window that covers the moment wins, and
 * outside every window the machine's base reservation applies.
 *
 * Pure: the service (./service.ts) evaluates it on every minute boundary and hands the answer to the machine's
 * admission (./admission.ts), which never touches a job already running. A smaller budget only stops new admissions.
 */
import type { Reservation } from './admission.ts';

/** ISO weekdays: 1 is Monday, 7 is Sunday. */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface ScheduleWindow {
  readonly id: string;
  /** The days it starts on. A window that crosses midnight also covers the early hours of the next day. */
  readonly days: readonly IsoWeekday[];
  /** Minutes after local midnight, 0–1439. */
  readonly startMinute: number;
  /** 1–1440. At or before `startMinute`: the window crosses midnight. */
  readonly endMinute: number;
  readonly reservation: Reservation;
}

export interface ReservationSchedule {
  /** An IANA zone (`America/Chicago`): the clock the windows are read in. */
  readonly timeZone: string;
  readonly windows: readonly ScheduleWindow[];
}

export interface LocalTime {
  readonly weekday: IsoWeekday;
  /** Minutes after local midnight. */
  readonly minute: number;
}

const WEEKDAYS: Readonly<Record<string, IsoWeekday>> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let format = formatters.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, format);
  }
  return format;
}

/** Whether `timeZone` is a zone this runtime knows (the API refuses a schedule in an unknown one). */
export function isTimeZone(timeZone: string): boolean {
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** The weekday and minute at `at` on the wall clock of `timeZone` (DST included: Intl does the conversion). */
export function localTime(at: Date, timeZone: string): LocalTime {
  const parts = formatter(timeZone).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === type)?.value ?? '';
  const weekday = WEEKDAYS[part('weekday')];
  if (weekday === undefined) throw new Error(`unreadable weekday in ${timeZone}`);
  return { weekday, minute: Number(part('hour')) * 60 + Number(part('minute')) };
}

const previousDay = (day: IsoWeekday): IsoWeekday => (day === 1 ? 7 : ((day - 1) as IsoWeekday));

/** Whether `window` covers the local moment `time`. */
export function covers(window: ScheduleWindow, time: LocalTime): boolean {
  const { startMinute: start, endMinute: end } = window;
  if (start < end) return window.days.includes(time.weekday) && time.minute >= start && time.minute < end;
  // Crosses midnight: from `start` on its own day, and until `end` on the next one.
  return (
    (window.days.includes(time.weekday) && time.minute >= start) ||
    (window.days.includes(previousDay(time.weekday)) && time.minute < end)
  );
}

/** The window in force at `at`, or null (the base reservation applies). The first one that covers it wins. */
export function activeWindow(schedule: ReservationSchedule | null, at: Date): ScheduleWindow | null {
  if (schedule === null || schedule.windows.length === 0) return null;
  const time = localTime(at, schedule.timeZone);
  return schedule.windows.find((window) => covers(window, time)) ?? null;
}

export interface EffectiveReservation {
  readonly reservation: Reservation | null;
  /** The window that set it, or null for the base. */
  readonly windowId: string | null;
  /** The largest reservation this machine can get from its base or any window (what a queued job is held to). */
  readonly ceiling: Reservation | null;
}

/** Each dimension's maximum over the base and every window. */
export function ceilingOf(base: Reservation | null, schedule: ReservationSchedule | null): Reservation | null {
  const all = [...(base === null ? [] : [base]), ...(schedule?.windows ?? []).map((window) => window.reservation)];
  if (all.length === 0) return null;
  return {
    memoryBytes: Math.max(...all.map((r) => r.memoryBytes)),
    cores: Math.max(...all.map((r) => r.cores)),
    maxJobs: Math.max(...all.map((r) => r.maxJobs)),
  };
}

export function effectiveReservation(
  base: Reservation | null,
  schedule: ReservationSchedule | null,
  at: Date,
): EffectiveReservation {
  const window = activeWindow(schedule, at);
  const reservation = window?.reservation ?? base;
  return {
    reservation,
    windowId: window?.id ?? null,
    ceiling: reservation === null ? null : ceilingOf(base, schedule),
  };
}

/** Why a schedule is not usable, or null: the API's check (the board's form sends whole schedules). */
export function scheduleProblem(schedule: ReservationSchedule): string | null {
  if (!isTimeZone(schedule.timeZone)) return `Unknown time zone ${schedule.timeZone}.`;
  if (schedule.windows.length > 24) return 'At most 24 windows.';
  const ids = new Set<string>();
  for (const window of schedule.windows) {
    if (ids.has(window.id)) return `Two windows are called ${window.id}.`;
    ids.add(window.id);
    if (window.days.length === 0) return `Window ${window.id} has no days.`;
    if (!Number.isInteger(window.startMinute) || window.startMinute < 0 || window.startMinute > 1439)
      return `Window ${window.id} starts outside the day.`;
    if (!Number.isInteger(window.endMinute) || window.endMinute < 1 || window.endMinute > 1440)
      return `Window ${window.id} ends outside the day.`;
  }
  return null;
}

/** Milliseconds until the next whole minute after `now` (when the service evaluates schedules again). */
export function untilNextMinute(now: Date): number {
  const ms = now.getTime();
  return 60_000 - (ms % 60_000) + 5;
}
