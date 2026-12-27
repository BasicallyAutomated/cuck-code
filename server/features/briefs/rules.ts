/**
 * The brief's rules as one object, so the proof runs every check against the real rules and again against a mutant
 * per rule (each must fail its own check), and the pure time arithmetic: a person's local day and morning.
 */
import { isTimeZone } from '../fleet/schedule.ts';

export interface BriefRules {
  /** One brief per person per local day (the day is the key); false keys it by the moment, so a restart makes another. */
  readonly oncePerDay: boolean;
  /** The cost is the ledger's sum; false reports nothing spent. */
  readonly costFromLedger: boolean;
  /** A night with nothing in it is said to be quiet; false files it as an ordinary (empty) brief. */
  readonly saysQuiet: boolean;
}

export const BRIEF_RULES: BriefRules = { oncePerDay: true, costFromLedger: true, saysQuiet: true };

export const DEFAULT_PREFERENCES = { enabled: true, hour: 7, timeZone: 'UTC' } as const;

/** How long a brief looks back when the person has no earlier one. */
export const FIRST_WINDOW_MS = 24 * 3_600_000;
/** The most lines of each list a brief shows. */
export const MAX_ENTRIES = 25;

export interface LocalMoment {
  /** `YYYY-MM-DD` on the wall clock of the zone. */
  readonly day: string;
  /** Minutes after local midnight. */
  readonly minute: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The local day and minute at `at` in `timeZone` (an unknown zone reads as UTC: a brief is never lost to a typo). */
export function localMoment(at: Date, timeZone: string): LocalMoment {
  const zone = isTimeZone(timeZone) ? timeZone : 'UTC';
  let format = formatters.get(zone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(zone, format);
  }
  const parts = format.formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === type)?.value ?? '00';
  return {
    day: `${part('year')}-${part('month')}-${part('day')}`,
    minute: Number(part('hour')) * 60 + Number(part('minute')),
  };
}

/** Whether the person's morning has come: their local clock is at or past `hour` (and today's brief is not made yet). */
export function isMorning(at: Date, timeZone: string, hour: number): boolean {
  return localMoment(at, timeZone).minute >= hour * 60;
}
