/**
 * The finance kit's formatting and registries, in the catalog's locale (Intl formatters made once per currency):
 * amounts with every minor digit and an optional sign, minor units as numbers for charts, display-only currency
 * conversion, a budget's level, and the category icon registry.
 */
import { LOCALE } from '../strings/locale.ts';
import type { IconName } from '../Icon/names.ts';
import type { BudgetLevel, MoneyValue } from '../types.ts';

const formats = new Map<string, Intl.NumberFormat>();

function formatter(currency: string, signed: boolean): Intl.NumberFormat {
  const key = `${currency}:${signed ? 'signed' : 'plain'}`;
  let format = formats.get(key);
  if (format === undefined) {
    format = new Intl.NumberFormat(LOCALE, {
      style: 'currency',
      currency,
      ...(signed ? { signDisplay: 'exceptZero' as const } : {}),
    });
    formats.set(key, format);
  }
  return format;
}

/** How many minor units a currency's major unit has as a power of ten (USD 2, JPY 0). */
export function minorDigits(currency: string): number {
  return formatter(currency, false).resolvedOptions().maximumFractionDigits ?? 2;
}

/** Minor units as a number of major units (1999 USD → 19.99): for charts and number fields. */
export function moneyToNumber(value: MoneyValue): number {
  return value.amountMinor / 10 ** minorDigits(value.currency);
}

/** Major units back to minor units, rounded (19.99 USD → 1999). */
export function numberToMinor(value: number, currency: string): number {
  return Math.round(value * 10 ** minorDigits(currency));
}

/**
 * An amount with every minor digit ("$1,204.50", "1.204,50 €"). `signed` writes the sign out for money in and out
 * ("+$12.00", "-$40.00"); zero has none.
 */
export function formatAmount(value: MoneyValue, options: { readonly signed?: boolean } = {}): string {
  return formatter(value.currency, options.signed === true).format(moneyToNumber(value));
}

/** One exchange rate: units of `currency` per unit of the base currency (the contract's `FinanceRate`). */
export interface ExchangeRate {
  readonly currency: string;
  readonly perBase: number;
}

/**
 * `value` in currency `to`, through the base currency of `rates`, for display only (never store the result). `null`
 * when a rate is missing.
 */
export function convertMoney(value: MoneyValue, to: string, rates: readonly ExchangeRate[]): MoneyValue | null {
  if (value.currency === to) return value;
  const from = rates.find((rate) => rate.currency === value.currency);
  const target = rates.find((rate) => rate.currency === to);
  if (from === undefined || target === undefined) return null;
  const major = (moneyToNumber(value) / from.perBase) * target.perBase;
  return { amountMinor: numberToMinor(major, to), currency: to };
}

/** The default share of a budget from which it warns. */
export const BUDGET_WARN_AT = 0.85;

/** Where spending stands against a limit: `over` past it, `warning` from `warnAt`, else `ok`. */
export function budgetLevel(spent: number, limit: number, warnAt = BUDGET_WARN_AT): BudgetLevel {
  if (spent > limit) return 'over';
  return limit > 0 && spent / limit >= warnAt ? 'warning' : 'ok';
}

/**
 * Category icon keys → icon names: THE registry the finance parts draw categories with. A server's new key is one
 * entry here (and an icon name in packages/ui/src/Icon/names.ts); an unknown key draws `categoryOther`.
 */
export const CATEGORY_ICONS: Readonly<Record<string, IconName>> = {
  groceries: 'categoryGroceries',
  dining: 'categoryDining',
  transport: 'categoryTransport',
  housing: 'categoryHousing',
  utilities: 'categoryUtilities',
  entertainment: 'categoryEntertainment',
  shopping: 'categoryShopping',
  health: 'categoryHealth',
  travel: 'categoryTravel',
  education: 'categoryEducation',
  gifts: 'categoryGifts',
  income: 'income',
  transfer: 'transfer',
  subscriptions: 'recurring',
  other: 'categoryOther',
};

export const categoryIconName = (key: string | null): IconName =>
  key === null ? 'categoryOther' : (CATEGORY_ICONS[key] ?? 'categoryOther');

/** What a split still has to assign, in the total's unsigned minor units: negative when the parts add up to more. */
export function splitRemainder(total: number, parts: readonly { readonly amountMinor: number | null }[]): number {
  return Math.abs(total) - parts.reduce((sum, part) => sum + (part.amountMinor ?? 0), 0);
}
