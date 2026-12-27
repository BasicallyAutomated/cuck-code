/** Contrast figures as ContrastBadge writes them, in the catalog's locale. */
import { LOCALE } from '../../strings/locale.ts';

const ratioFormat = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const minFormat = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 2 });

/** A ratio with brand:check's digits (`toFixed(2)`), so the gallery and `pnpm brand:check` print the same figure. */
export const formatRatio = (ratio: number): string => ratioFormat.format(Number(ratio.toFixed(2)));

/** A minimum as written in the policy (4.5, 3). */
export const formatMinimum = (min: number): string => minFormat.format(min);
