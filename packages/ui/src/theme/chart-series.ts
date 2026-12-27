/**
 * Chart series slots — ONE list shared by:
 *  - brand.config.ts (every slot must have a {light, dark} color: enforced by the schema),
 *  - the token generator (emits `--color-chart-<slot>`),
 *  - the UI library's charts (the n-th series of a chart takes slot n, wrapping after the last).
 * Slots are ordinal, not semantic: slot 1 is the first series of every chart. Order the palette so neighbours
 * differ clearly in hue and lightness.
 */
export const CHART_SERIES = ['1', '2', '3', '4', '5', '6'] as const;

export type ChartSeries = (typeof CHART_SERIES)[number];
