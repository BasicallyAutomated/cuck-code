/**
 * Formatting shared by the privacy components, in the catalog's locale (packages/ui/src/lib/instant-format.ts).
 */
import { formatDate, parseIsoDate } from '../lib/dates.ts';
import { formatInstant } from '../lib/instant-format.ts';

/**
 * A calendar date (`YYYY-MM-DD`, a legal document's effective date) in words ("Oct 1, 2026"), as the date it is: no
 * time zone moves it to another day (noon UTC is the next day from UTC+13 on). Any other value is formatted as an
 * instant.
 */
export function formatLegalDate(date: string): string {
  return parseIsoDate(date) === undefined ? formatInstant(date, 'dateYear') : formatDate(date, 'field');
}
