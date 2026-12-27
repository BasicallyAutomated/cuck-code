/**
 * Meter — a measure towards a target: the label and "value of target" (or the share, for a percent format) above a
 * rounded track whose fill is the first chart color. Exposed as an ARIA meter with the same text as its value, so it is read the way it is shown.
 */
import { t } from '../adapters/strings.ts';
import type { MeterProps } from '../types.ts';
import { formatValue } from '../Chart/format.ts';
import { useId } from 'react';
import styles from './Meter.module.css';

export function Meter({ label, value, max, format }: MeterProps) {
  const labelId = useId();
  // A percentage already says "of what" (25%, not "25% of 100%"); other figures name their target.
  const text =
    format?.kind === 'percent'
      ? formatValue(max > 0 ? value / max : 0, format)
      : t('ui.chart.valueOf', { value: formatValue(value, format), max: formatValue(max, format) });
  const fraction = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <div className={styles['meter']} data-ui="meter">
      <div className={styles['head']}>
        <span id={labelId} className={styles['label']}>
          {label}
        </span>
        <span className={styles['value']} aria-hidden="true">
          {text}
        </span>
      </div>
      <div
        role="meter"
        aria-labelledby={labelId}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={Math.min(max, Math.max(0, value))}
        aria-valuetext={text}
        className={styles['track']}
      >
        <span className={styles['fill']} style={{ inlineSize: `${String(fraction * 100)}%` }} />
      </div>
    </div>
  );
}
