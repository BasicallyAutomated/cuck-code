/**
 * LineChart — series over ordered categories (usually time) as smooth lines, or as lines over a soft fade
 * (`area`). Round value ticks from zero, quiet gridlines, a legend when there is more than one series, and the
 * figures as a hidden data table.
 */
import { useId } from 'react';
import { t } from '../adapters/strings.ts';
import type { LineChartProps } from '../types.ts';
import { CategoryAxis, DataTable, GridLines, Legend, ValueAxis } from './ChartParts.tsx';
import { areaPath, smoothPath, valueTicks, xOf, yOf } from './scale.ts';
import { seriesSlot } from './series.ts';
import styles from './chart.module.css';

export function LineChart({ categories, series, format, categoryLabel, variant = 'line' }: LineChartProps) {
  const fadeId = useId();
  const max = Math.max(0, ...series.flatMap((s) => s.values));
  const ticks = valueTicks(max);
  const top = ticks.at(-1) ?? 0;
  const count = categories.length;

  return (
    <div className={styles['chart']} data-ui="line-chart">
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
            {series.map((s, index) => {
              const points = s.values.map((value, i) => [xOf(i, count), yOf(value, top)] as const);
              const line = smoothPath(points);
              const slot = seriesSlot(index);
              const gradient = `${fadeId}-${slot}`;
              return (
                <g key={s.id} data-series={slot}>
                  {variant === 'area' && points.length > 1 ? (
                    <>
                      <defs>
                        <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                          <stop offset="0" className={styles['fade-top']} />
                          <stop offset="1" className={styles['fade-bottom']} />
                        </linearGradient>
                      </defs>
                      <path
                        className={styles['area']}
                        fill={`url(#${gradient})`}
                        d={areaPath(line, points[0]?.[0] ?? 0, points.at(-1)?.[0] ?? 100)}
                      />
                    </>
                  ) : null}
                  <path className={styles['line']} d={line} />
                </g>
              );
            })}
          </svg>
        </div>
        <CategoryAxis categories={categories} />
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
