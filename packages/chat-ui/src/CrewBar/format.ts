/**
 * The crew's numbers in the catalog's locale (formatters made once): spend in US dollars (the ledger's currency),
 * elapsed times as a clock, counts with the kit's plural rule.
 */
import { LOCALE } from '@cuckcode/ui/internal/strings/locale.ts';
import { formatClock } from '@cuckcode/ui/internal/Chat/format.ts';

const usd = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });

export function formatUsd(amount: number): string {
  return usd.format(amount);
}

/** Milliseconds since `fromIso` (to `toIso`, else `now`) as a clock ("4:05"); null when the start is unknown. */
export function elapsed(
  fromIso: string | null | undefined,
  toIso: string | null | undefined,
  now: Date,
): string | null {
  if (fromIso === null || fromIso === undefined) return null;
  const from = Date.parse(fromIso);
  const to = toIso === null || toIso === undefined ? now.getTime() : Date.parse(toIso);
  if (Number.isNaN(from) || Number.isNaN(to)) return null;
  return formatClock(Math.max(0, Math.round((to - from) / 1000)));
}
