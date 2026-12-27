/**
 * The library's one way to write an instant (an ISO timestamp) in the catalog's locale, for every part that shows
 * when something happened (ActivityList, Timeline, the collaboration kit's comments, activity, audit log and
 * members). Formatters are made once. An unreadable value is shown as given. Chat's own words for times ("Today",
 * "5 min. ago", a message's time) are in ../Chat/format.ts.
 */
import { LOCALE } from '../strings/locale.ts';

const FORMATS = {
  /** "14:20" */
  time: new Intl.DateTimeFormat(LOCALE, { hour: 'numeric', minute: '2-digit' }),
  /** "Sep 30" */
  date: new Intl.DateTimeFormat(LOCALE, { month: 'short', day: 'numeric' }),
  /** "Sep 30, 2026" */
  dateYear: new Intl.DateTimeFormat(LOCALE, { month: 'short', day: 'numeric', year: 'numeric' }),
  /** "Sep 30, 14:20" */
  dateTime: new Intl.DateTimeFormat(LOCALE, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
  /** "Fri 8:00" (a moment within the coming week) */
  weekdayTime: new Intl.DateTimeFormat(LOCALE, { weekday: 'short', hour: 'numeric', minute: '2-digit' }),
} as const;

export type InstantFormat = keyof typeof FORMATS;

export function formatInstant(iso: string, format: InstantFormat = 'dateTime'): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : FORMATS[format].format(date);
}
