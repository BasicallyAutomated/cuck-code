/**
 * BarChart — series over ordered categories as rounded columns, side by side or `stacked`. Columns are HTML boxes
 * (crisp corners from the radius roles at any size); gridlines and ticks match LineChart.
 */
import { t } from '../adapters/strings.ts';
import type { BarChartProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import { CategoryAxis, DataTable, GridLines, Legend, ValueAxis } from './ChartParts.tsx';
import { valueTicks } from './scale.ts';
import { seriesSlot } from './series.ts';
import styles from './chart.module.css';

const percent = (value: number, top: number): string => `${String(top > 0 ? (Math.max(0, value) / top) * 100 : 0)}%`;

export function BarChart({ categories, series, format, categoryLabel, stacked = false }: BarChartProps) {
  const totals = categories.map((_, i) => series.reduce((sum, s) => sum + Math.max(0, s.values[i] ?? 0), 0));
  const max = stacked ? Math.max(0, ...totals) : Math.max(0, ...series.flatMap((s) => s.values));
  const ticks = valueTicks(max);
  const top = ticks.at(-1) ?? 0;

  return (
    <div className={styles['chart']} data-ui="bar-chart">
      {series.length > 1 ? <Legend entries={series} /> : null}
      <div className={styles['frame']}>
        <ValueAxis ticks={ticks} {...(format === undefined ? {} : { format })} />
        <div className={styles['plot']}>
          <svg
            className={styles['svg']}
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
            focusable="false"
            data-ui="chart-plot"
          >
            <GridLines ticks={ticks} />
          </svg>
          <div className={styles['bar-bands']} aria-hidden="true">
            {categories.map((category, i) => (
              <div
                key={`${category}-${String(i)}`}
                className={cx(styles['bar-band'], stacked && styles['bar-stacked'])}
              >
                {series.map((s, index) => (
                  <span
                    key={s.id}
                    className={styles['bar']}
                    data-series={seriesSlot(index)}
                    style={{ blockSize: percent(s.values[i] ?? 0, top) }}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
        <CategoryAxis categories={categories} centered />
      </div>
      <DataTable
        firstColumn={categoryLabel ?? t('ui.chart.category')}
        columns={series.map((s) => ({ id: s.id, label: s.label }))}
        rows={categories.map((category, i) => ({
          id: String(i),
          label: category,
          values: series.map((s) => s.values[i] ?? 0),
        }))}
        format={format}
      />
    </div>
  );
}
