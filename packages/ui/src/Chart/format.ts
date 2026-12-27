/**
 * Number formatting for charts and figures, from the catalog's locale. One formatter per ValueFormat (cached), so a
 * chart's axis, its data table and the headline figure above it always agree.
 */
import { LOCALE } from '../strings/locale.ts';
import type { ValueFormat } from '../types.ts';

const cache = new Map<string, Intl.NumberFormat>();

function formatter(key: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  let format = cache.get(key);
  if (format === undefined) {
    format = new Intl.NumberFormat(LOCALE, options);
    cache.set(key, format);
  }
  return format;
}

const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;

/** Seconds in the largest unit that keeps the number readable: 42 s, 3.5 min, 2.1 h. */
function formatDuration(seconds: number): string {
  const [unit, amount] =
    Math.abs(seconds) >= SECONDS_PER_HOUR
      ? (['hour', seconds / SECONDS_PER_HOUR] as const)
      : Math.abs(seconds) >= SECONDS_PER_MINUTE
        ? (['minute', seconds / SECONDS_PER_MINUTE] as const)
        : (['second', seconds] as const);
  return formatter(`duration:${unit}`, {
    style: 'unit',
    unit,
    unitDisplay: 'narrow',
    maximumFractionDigits: 1,
  }).format(amount);
}

/** The figure as written in text, legends and data tables. */
export function formatValue(value: number, format: ValueFormat = { kind: 'number' }): string {
  switch (format.kind) {
    case 'number':
      return formatter('number', { maximumFractionDigits: 1 }).format(value);
    case 'compact':
      return formatter('compact', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
    case 'percent':
      return formatter('percent', { style: 'percent', maximumFractionDigits: 1 }).format(value);
    case 'currency':
      // Whole amounts drop the zero cents ($12,480, not $12,480.00): figures stay short enough for a quarter tile.
      return formatter(`currency:${format.currency}`, {
        style: 'currency',
        currency: format.currency,
        trailingZeroDisplay: 'stripIfInteger',
      }).format(value);
    case 'duration':
      return formatDuration(value);
  }
}

const MS_PER_SECOND = 1000;

/**
 * An elapsed time given in milliseconds (a test case, a command): under a second in milliseconds ("4ms"), otherwise
 * like the `duration` format ("1.2s", "3.5min").
 */
export function formatElapsedMs(ms: number): string {
  if (Math.abs(ms) < MS_PER_SECOND) {
    return formatter('duration:millisecond', { style: 'unit', unit: 'millisecond', unitDisplay: 'narrow' }).format(
      Math.round(ms),
    );
  }
  return formatDuration(ms / MS_PER_SECOND);
}

/** The figure on an axis tick: like formatValue, with long numbers and amounts shortened (12K, $1.2M). */
export function formatAxisValue(value: number, format: ValueFormat = { kind: 'number' }): string {
  switch (format.kind) {
    case 'number':
      return formatValue(value, { kind: 'compact' });
    case 'currency':
      return formatter(`currency-compact:${format.currency}`, {
        style: 'currency',
        currency: format.currency,
        notation: 'compact',
        maximumFractionDigits: 1,
      }).format(value);
    default:
      return formatValue(value, format);
  }
}

/** A fractional change as an unsigned percentage ("12.4%"); the direction is said in words or by an icon. */
export function formatChange(change: number): string {
  return formatter('change', { style: 'percent', maximumFractionDigits: 1 }).format(Math.abs(change));
}
