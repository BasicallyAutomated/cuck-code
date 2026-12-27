/** How the 3D parts write figures: whole numbers in the catalog's locale ("12,480"), sizes in decimal units. */
import { LOCALE } from '../../strings/locale.ts';

export { formatBytes } from '../../Chat/format.ts';

const whole = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });

export const formatWhole = (value: number): string => whole.format(value);
