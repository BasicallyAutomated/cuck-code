/**
 * Time-chart bucket labels. Buckets are server times in UTC (the server buckets in UTC), so they are written in
 * UTC too: a day bucket starting at midnight UTC stays that day in every time zone.
 */
import type { TimeSeriesWidget } from '../contract/app-contract.generated.ts';
import { LOCALE } from '../strings/locale.ts';

const BUCKET_FORMATS: Readonly<Record<TimeSeriesWidget['granularity'], Intl.DateTimeFormat>> = {
  hour: new Intl.DateTimeFormat(LOCALE, { hour: 'numeric', timeZone: 'UTC' }),
  day: new Intl.DateTimeFormat(LOCALE, { month: 'short', day: 'numeric', timeZone: 'UTC' }),
  week: new Intl.DateTimeFormat(LOCALE, { month: 'short', day: 'numeric', timeZone: 'UTC' }),
  month: new Intl.DateTimeFormat(LOCALE, { month: 'short', year: 'numeric', timeZone: 'UTC' }),
};

/** One x-axis label per bucket (an unparsable timestamp is shown as sent). */
export function bucketLabels(widget: TimeSeriesWidget): string[] {
  const format = BUCKET_FORMATS[widget.granularity];
  return widget.buckets.map((iso) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? iso : format.format(date);
  });
}
