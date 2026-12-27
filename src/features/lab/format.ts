/** Times and durations on the Lab (locale from the catalog). */
import { LOCALE } from '../../copy/index.ts';
import { formatValue } from '@cuckcode/ui';

const timeFormat = new Intl.DateTimeFormat(LOCALE, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

export function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : timeFormat.format(date);
}

/** Milliseconds in the largest readable unit (formatValue's duration takes seconds). */
export const formatMs = (ms: number): string => formatValue(ms / 1000, { kind: 'duration' });
