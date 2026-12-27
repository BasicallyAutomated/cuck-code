/**
 * Counts in library copy: locale digits and the catalog's `one`/`other` plural form, both from the catalog's
 * locale. The library keeps its own copy of these two helpers (the app shell has the same pair) because
 * packages/ui/src must not import from src/app.
 */
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';
import { LOCALE } from '../strings/locale.ts';

const pluralRules = new Intl.PluralRules(LOCALE);
const numberFormat = new Intl.NumberFormat(LOCALE);

/** Which catalog form a count takes (catalog entries provide `one` and `other`). */
export function pluralForm(count: number): 'one' | 'other' {
  return pluralRules.select(count) === 'one' ? 'one' : 'other';
}

export const formatCount = (count: number): string => numberFormat.format(count);

/** The highest count a badge draws as digits by default; above it, "99+". */
export const BADGE_MAX = 99;

/** Badge digits, capped: "99+" above `max` (the catalog's overflow form). */
export function formatBadgeCount(count: number, max = BADGE_MAX): string {
  return count > max ? t('ui.countBadge.overflow', { max: formatCount(max) }) : formatCount(count);
}

/** The worded description of a navigation badge ("3 new items"), for NavItem and NavAction. */
export function navBadgeDescription(count: number): CopyText {
  return pluralForm(count) === 'one'
    ? t('ui.navItem.badge.one', { count: formatCount(count) })
    : t('ui.navItem.badge.other', { count: formatCount(count) });
}

/** The worded description of an unread count ("3 unread"): the real count, never the capped digits. */
export function unreadDescription(count: number): CopyText {
  return pluralForm(count) === 'one'
    ? t('ui.countBadge.unread.one', { count: formatCount(count) })
    : t('ui.countBadge.unread.other', { count: formatCount(count) });
}
