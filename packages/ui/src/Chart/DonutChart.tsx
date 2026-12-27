/**
 * DonutChart — parts of a whole as a ring, the total in the middle and a legend with each part's share. Slices
 * are separated by a hairline gap of the tile's own surface, so neighbours read apart without a hard outline.
 */
import { t } from '../adapters/strings.ts';
import type { DonutChartProps } from '../types.ts';
import { DataTable, Legend } from './ChartParts.tsx';
import { formatValue } from './format.ts';
import { seriesSlot } from './series.ts';
import styles from './chart.module.css';

/** Ring thickness in the 0–100 box. */
const RING_WIDTH = 11;
/** Ring geometry in the 0–100 box; `pathLength={100}` makes every dash length a percent of the circumference. */
const CENTER = 50;
const RADIUS = CENTER - RING_WIDTH / 2;
/** Gap between slices, in percent of the circumference. */
const GAP = 0.6;

export function DonutChart({ parts, format, totalLabel }: DonutChartProps) {
  const total = parts.reduce((sum, part) => sum + Math.max(0, part.value), 0);
  const share = (value: number): number => (total > 0 ? Math.max(0, value) / total : 0);
  // Where each slice starts along the ring (percent of the circumference): the running sum of the shares before it.
  const starts = parts.map((_, index) => parts.slice(0, index).reduce((sum, part) => sum + share(part.value) * 100, 0));

  return (
    <div className={styles['chart']} data-ui="donut-chart">
      <div className={styles['donut-layout']}>
        <div className={styles['donut-ring']}>
          <svg
            className={styles['donut-svg']}
            viewBox="0 0 100 100"
            aria-hidden="true"
            focusable="false"
            data-ui="chart-plot"
          >
            <circle
              className={styles['donut-track']}
              cx={CENTER}
              cy={CENTER}
              r={RADIUS}
              pathLength={100}
              strokeWidth={RING_WIDTH}
            />
            {parts.map((part, index) => {
              const length = share(part.value) * 100;
              const drawn = Math.max(0, length - (parts.length > 1 ? GAP : 0));
              const dash = `${String(drawn)} ${String(100 - drawn)}`;
              const start = starts[index] ?? 0;
              return (
                <circle
                  key={part.id}
                  className={styles['donut-slice']}
                  data-series={seriesSlot(index)}
                  cx={CENTER}
                  cy={CENTER}
                  r={RADIUS}
                  pathLength={100}
                  strokeWidth={RING_WIDTH}
                  strokeDasharray={dash}
                  // Clockwise from twelve o'clock (the circle starts at three; a quarter turn back is 25).
                  strokeDashoffset={String(25 - start)}
                />
              );
            })}
          </svg>
          <div className={styles['donut-center']} aria-hidden="true">
            <span className={styles['donut-total']}>{formatValue(total, format)}</span>
            <span className={styles['donut-total-label']}>{totalLabel ?? t('ui.chart.total')}</span>
          </div>
        </div>
        <Legend
          entries={parts.map((part) => ({
            id: part.id,
            label: part.label,
            value: formatValue(share(part.value), { kind: 'percent' }),
          }))}
        />
      </div>
      <DataTable
        firstColumn={t('ui.chart.category')}
        columns={[{ id: 'value', label: totalLabel ?? t('ui.chart.total') }]}
        rows={parts.map((part) => ({ id: part.id, label: part.label, values: [part.value] }))}
        format={format}
      />
    </div>
  );
}
