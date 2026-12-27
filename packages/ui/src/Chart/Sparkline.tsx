/** Sparkline — a small smooth trend with no axes, under a soft fade. Decorative: the figure beside it is the content. */
import { useId } from 'react';
import type { SparklineProps } from '../types.ts';
import { areaPath, smoothPath, valueTicks, xOf, yOf } from './scale.ts';
import { seriesSlot } from './series.ts';
import styles from './chart.module.css';

/** Headroom so the line's top and bottom never touch the box edge (percent of the box). */
const INSET = 8;

export function Sparkline({ values, series = 1 }: SparklineProps) {
  const fadeId = useId();
  const min = Math.min(...values);
  const max = Math.max(...values);
  // A sparkline shows shape, not magnitude: scale from the lowest point, not from zero.
  const span = max - min || (valueTicks(max).at(-1) ?? 1);
  const y = (value: number): number => INSET + (yOf(value - min, span) / 100) * (100 - 2 * INSET);
  const points = values.map((value, i) => [xOf(i, values.length), y(value)] as const);
  const line = smoothPath(points);
  return (
    <svg
      className={styles['spark']}
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
      data-ui="sparkline"
      data-series={seriesSlot(series - 1)}
    >
      <defs>
        <linearGradient id={fadeId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" className={styles['fade-top']} />
          <stop offset="1" className={styles['fade-bottom']} />
        </linearGradient>
      </defs>
      {points.length > 1 ? (
        <path className={styles['area']} fill={`url(#${fadeId})`} d={areaPath(line, 0, 100)} />
      ) : null}
      <path className={styles['line']} d={line} />
    </svg>
  );
}
