/**
 * Intl options and formatters for the number inputs (NumberField, Slider) from their `format` prop, so they write
 * numbers the way the rest of the library does (formatValue): the catalog's locale, a percent as a fraction, ISO
 * currency codes. Formatters are cached per format.
 */
import { LOCALE } from '../strings/locale.ts';
import type { NumberFieldFormat } from '../types.ts';

export function numberFormatOptions(format: NumberFieldFormat | undefined): Intl.NumberFormatOptions | undefined {
  switch (format?.kind) {
    case undefined:
    case 'number':
      return undefined;
    case 'percent':
      return { style: 'percent', maximumFractionDigits: 1 };
    case 'currency':
      return { style: 'currency', currency: format.currency };
  }
}

const cache = new Map<string, Intl.NumberFormat>();

export function numberFormatter(format: NumberFieldFormat | undefined): Intl.NumberFormat {
  const key =
    format === undefined ? 'number' : format.kind === 'currency' ? `currency:${format.currency}` : format.kind;
  let formatter = cache.get(key);
  if (formatter === undefined) {
    formatter = new Intl.NumberFormat(LOCALE, numberFormatOptions(format));
    cache.set(key, formatter);
  }
  return formatter;
}
