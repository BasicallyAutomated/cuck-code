/**
 * Series colors: the n-th series of a chart takes the brand's n-th chart slot (`--color-chart-<n>`, from
 * brand/chart-series.ts), wrapping after the last. Components stamp the slot as `data-series`; chart.module.css
 * maps each slot to its token, so the palette lives in the brand file alone.
 */
import { CHART_SERIES, type ChartSeries } from '../theme/chart-series.ts';

export function seriesSlot(index: number): ChartSeries {
  const count = CHART_SERIES.length;
  return CHART_SERIES[((index % count) + count) % count] ?? CHART_SERIES[0];
}
