/**
 * Billing formatting shared by the billing components, all in the catalog's locale (Intl, formatters made once per
 * currency): money from minor units, usage levels and figures, card brand names.
 */
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';
import { LOCALE } from '../strings/locale.ts';
import { formatBytes } from '../Chat/format.ts';
import { formatCount } from '../lib/count.ts';
import type { MoneyValue, UsageFormat, UsageLevel } from '../types.ts';

const moneyFormats = new Map<string, Intl.NumberFormat>();

/** An amount in its currency ("$20", "20,00 €"): whole amounts without decimals. */
export function formatMoney(value: MoneyValue): string {
  const key = value.currency;
  let format = moneyFormats.get(key);
  if (format === undefined) {
    format = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: value.currency });
    moneyFormats.set(key, format);
  }
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  const amount = value.amountMinor / 10 ** digits;
  if (Number.isInteger(amount)) {
    return new Intl.NumberFormat(LOCALE, {
      style: 'currency',
      currency: value.currency,
      maximumFractionDigits: 0,
    }).format(amount);
  }
  return format.format(amount);
}

/** The default share of a limit from which a meter warns. */
export const USAGE_WARN_AT = 0.8;

/** How much of a limit is used: `reached` at or over it, `warning` from `warnAt`, else `ok` (unlimited: `ok`). */
export function usageLevel(used: number, limit: number | null, warnAt = USAGE_WARN_AT): UsageLevel {
  if (limit === null) return 'ok';
  if (limit <= 0 || used >= limit) return 'reached';
  return used / limit >= warnAt ? 'warning' : 'ok';
}

/** A usage figure as the meters write it. */
export function formatUsage(value: number, format: UsageFormat = 'count'): string {
  return format === 'bytes' ? formatBytes(value) : formatCount(value);
}

/** "312 of 1,000", or "312 · Unlimited". */
export function usageText(used: number, limit: number | null, format: UsageFormat = 'count'): CopyText {
  return limit === null
    ? t('ui.usage.unlimited', { used: formatUsage(used, format) })
    : t('ui.usage.valueOf', { used: formatUsage(used, format), limit: formatUsage(limit, format) });
}

/** Card brands the catalog names (`ui.paymentMethod.brands`); any other brand shows as the provider gives it. */
const CARD_BRANDS = ['visa', 'mastercard', 'amex', 'discover', 'jcb', 'unionpay', 'diners'] as const;
type CardBrand = (typeof CARD_BRANDS)[number];
const isCardBrand = (brand: string): brand is CardBrand => (CARD_BRANDS as readonly string[]).includes(brand);

export function cardBrandName(brand: string): string {
  const key = brand.toLowerCase();
  return isCardBrand(key) ? t(`ui.paymentMethod.brands.${key}`) : brand;
}
