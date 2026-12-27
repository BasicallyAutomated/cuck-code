/**
 * Brand glyph data: hand-drawn line icons stored as SVG path data on the 24-unit icon grid (`viewBox="0 0 24 24"`).
 * `Icon` draws them stroke-only in `currentColor` with round caps and joins, at the brand stroke width
 * (`--cc-icon-stroke`); nothing about colour, width or caps lives in the data.
 */

/** One stroke of a glyph: SVG path data, coordinates on the 24-unit grid, inside the 2–22 keyline. */
export interface GlyphPath {
  readonly d: string;
  /** Drawn in the accent token instead of the text ink. At most one path per glyph. */
  readonly accent?: true;
}

export interface BrandGlyph {
  /** The glyph as drawn for `md` and `lg` (20 px and up). At most four paths. */
  readonly paths: readonly GlyphPath[];
  /** Optional simplified drawing for `sm` (16 px): fewer, plainer strokes where the full one would blur. */
  readonly small?: readonly GlyphPath[];
}
