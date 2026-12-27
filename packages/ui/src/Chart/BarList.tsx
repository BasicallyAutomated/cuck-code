/**
 * BarList — ranked parts as slim horizontal bars: the label and value above each bar. Lengths are relative to the
 * largest part, so the leader always spans the track.
 */
import { t } from '../adapters/strings.ts';
import type { BarListProps } from '../types.ts';
import { DataTable } from './ChartParts.tsx';
import { formatValue } from './format.ts';
import styles from './chart.module.css';

export function BarList({ parts, format }: BarListProps) {
  const max = Math.max(0, ...parts.map((part) => part.value));
  return (
    <div className={styles['chart']} data-ui="bar-list">
      <ul className={styles['list']} aria-hidden="true">
        {parts.map((part) => (
          <li key={part.id} className={styles['list-row']}>
            <span className={styles['list-head']}>
              <span className={styles['list-label']}>{part.label}</span>
              <span className={styles['list-value']}>{formatValue(part.value, format)}</span>
            </span>
            <span className={styles['list-track']}>
              <span
                className={styles['list-bar']}
                data-series="1"
                style={{ inlineSize: `${String(max > 0 ? (Math.max(0, part.value) / max) * 100 : 0)}%` }}
              />
            </span>
          </li>
        ))}
      </ul>
      <DataTable
        firstColumn={t('ui.chart.category')}
        columns={[{ id: 'value', label: t('ui.chart.total') }]}
        rows={parts.map((part) => ({ id: part.id, label: part.label, values: [part.value] }))}
        format={format}
      />
    </div>
  );
}
