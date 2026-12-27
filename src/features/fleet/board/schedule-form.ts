/**
 * The schedule editor's pure half: HH:MM ↔ minutes after midnight, a window's one-line summary, and turning the
 * form's rows into the contract's schedule (or the first problem with them).
 */
import { formatBytes } from '@cuckcode/ui';
import type { FleetSchedule, FleetScheduleWindow } from '../../../api/contract/index.ts';
import { formatCount } from '../../../app/shell/index.ts';
import type { CopyText, useCopy } from '../../../copy/index.ts';

type T = ReturnType<typeof useCopy>;

export const WEEKDAYS = ['1', '2', '3', '4', '5', '6', '7'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const hhmm = (minute: number): string =>
  `${String(Math.floor(minute / 60) % 24).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

/** Minutes after midnight for `HH:MM` (24:00 is the end of the day), or null. */
export function minutesOf(text: string, end = false): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (match === null) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (minutes > 59 || hours > 24 || (hours === 24 && (minutes !== 0 || !end))) return null;
  return hours * 60 + minutes;
}

export function windowText(t: T, window: FleetScheduleWindow, zone: string): CopyText {
  return t('fleet.board.schedule.window', {
    days: window.days.map((day) => t(`fleet.board.schedule.weekday.d${String(day) as Weekday}`)).join(' '),
    from: hhmm(window.startMinute),
    to: window.endMinute === 1440 ? '24:00' : hhmm(window.endMinute),
    zone,
    memory: formatBytes(window.reservation.memoryBytes),
    cores: formatCount(window.reservation.cores),
    jobs: formatCount(window.reservation.maxJobs),
  });
}

/** One row of the editor. */
export interface WindowDraft {
  readonly id: string;
  readonly days: readonly Weekday[];
  readonly from: string;
  readonly to: string;
  readonly memoryGiB: number | null;
  readonly cores: number | null;
  readonly jobs: number | null;
}

const GIB = 1024 ** 3;

export function draftOf(window: FleetScheduleWindow): WindowDraft {
  return {
    id: window.id,
    days: window.days.map((day) => String(day) as Weekday),
    from: hhmm(window.startMinute),
    to: window.endMinute === 1440 ? '24:00' : hhmm(window.endMinute),
    memoryGiB: Math.round((window.reservation.memoryBytes / GIB) * 10) / 10,
    cores: window.reservation.cores,
    jobs: window.reservation.maxJobs,
  };
}

/** The contract schedule from the editor's rows, or the index of the first row that is not complete. */
export function scheduleOf(
  zone: string,
  drafts: readonly WindowDraft[],
): { readonly schedule: FleetSchedule } | { readonly badRow: number } {
  const windows: FleetScheduleWindow[] = [];
  for (const [index, draft] of drafts.entries()) {
    const start = minutesOf(draft.from);
    const end = minutesOf(draft.to, true);
    if (
      start === null ||
      start >= 1440 ||
      end === null ||
      end < 1 ||
      draft.days.length === 0 ||
      draft.memoryGiB === null ||
      draft.memoryGiB <= 0 ||
      draft.cores === null ||
      draft.cores <= 0 ||
      draft.jobs === null ||
      draft.jobs < 1
    ) {
      return { badRow: index };
    }
    windows.push({
      id: draft.id,
      days: draft.days.map(Number),
      startMinute: start,
      endMinute: end,
      reservation: { memoryBytes: Math.round(draft.memoryGiB * GIB), cores: draft.cores, maxJobs: draft.jobs },
    });
  }
  return { schedule: { timeZone: zone, windows } };
}
