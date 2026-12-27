/**
 * How every brand glyph is drawn: the 24-unit grid, stroke-only in `currentColor`, round caps and joins. The width
 * comes from `--cc-icon-stroke` (Icon.module.css), never from here. `pnpm check:icons` asserts these values.
 */
export const GLYPH_GRID = 24;

export const GLYPH_SVG_ATTRIBUTES = {
  xmlns: 'http://www.w3.org/2000/svg',
  viewBox: `0 0 ${String(GLYPH_GRID)} ${String(GLYPH_GRID)}`,
  fill: 'none',
  stroke: 'currentColor',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;
