/**
 * Colour echoes: a syntax scope or chart slot may name a role (`keyword: 'accent'`, `'1': 'accent'`) instead of a
 * `{ light, dark }` pair, so it follows that role through a rebrand or a design variant without a second edit.
 * Every reader resolves through `schemeColorOf`; the generated tokens hold the resolved pair, exactly as if it had
 * been written out. Environment-neutral (the app, Vite, scripts and tests).
 */
import type { BrandColors, ColorRole, SchemeColor, SchemeColorOrRole } from './types.ts';

/** The pair a syntax scope or chart slot paints with: its own, or the named role's. */
export function schemeColorOf(colors: BrandColors, value: SchemeColorOrRole): SchemeColor {
  return typeof value === 'string' ? colors[value] : value;
}

/** The role a syntax scope or chart slot echoes, or undefined when it has its own pair. */
export const echoedRole = (value: SchemeColorOrRole): ColorRole | undefined =>
  typeof value === 'string' ? value : undefined;
