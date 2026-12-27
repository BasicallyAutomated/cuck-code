/**
 * Building blocks every chart shares: the legend (series names with their color), the value axis, the category
 * axis, and the data table that carries a chart's figures for assistive technology while the marks stay
 * aria-hidden.
 */
import type { ReactNode } from 'react';
import type { CopyText } from '../strings/copy-text.ts';
import type { ValueFormat } from '../types.ts';
import { cx } from '../lib/cx.ts';
import hidden from '../primitives/visually-hidden.module.css';
import { formatAxisValue, formatValue } from './format.ts';
import { labelIndices, xOf, yOf } from './scale.ts';
import { seriesSlot } from './series.ts';
import { useTileTitleId } from './tile-context.ts';
import styles from './chart.module.css';

/** Most category labels drawn under a plot (fewer on compact layouts: every other one is hidden). */
const MAX_CATEGORY_LABELS = 7;

export interface LegendEntry {
  readonly id: string;
  readonly label: string;
  /** Shown after the label (a donut's share); omit for a plain key. */
  readonly value?: string;
}

/** Series key, in series order. Hidden from assistive technology: the data table names every series. */
export function Legend({ entries }: { readonly entries: readonly LegendEntry[] }) {
  return (
    <ul className={styles['legend']} aria-hidden="true">
      {entries.map((entry, index) => (
        <li key={entry.id} className={styles['legend-item']} data-series={seriesSlot(index)}>
          <span className={styles['swatch']} />
          <span>{entry.label}</span>
          {entry.value === undefined ? null : <span className={styles['legend-value']}>{entry.value}</span>}
        </li>
      ))}
    </ul>
  );
}

/** Tick labels down the value axis, each centred on its gridline. */
export function ValueAxis({ ticks, format }: { readonly ticks: readonly number[]; readonly format?: ValueFormat }) {
  const top = ticks.at(-1) ?? 0;
  return (
    <div className={styles['y-axis']} aria-hidden="true">
      {ticks.map((tick) => (
        <span
          key={tick}
          className={cx(styles['y-tick'], styles['axis-text'])}
          style={{ insetBlockStart: `${String(yOf(tick, top))}%` }}
        >
          {formatAxisValue(tick, format)}
        </span>
      ))}
    </div>
  );
}

/**
 * Category names under the plot, spread evenly (first and last always shown). `centered` puts each label under
 * the middle of its band (bars) instead of on its point (lines).
 */
export function CategoryAxis({
  categories,
  centered = false,
}: {
  readonly categories: readonly string[];
  readonly centered?: boolean;
}) {
  const count = categories.length;
  const shown = labelIndices(count, MAX_CATEGORY_LABELS);
  const at = (index: number): number => (centered ? ((index + 0.5) / Math.max(count, 1)) * 100 : xOf(index, count));
  return (
    <div className={cx(styles['x-axis'], !centered && styles['x-axis-points'])} aria-hidden="true">
      {shown.map((index, order) => (
        <span
          key={index}
          className={cx(
            styles['x-tick'],
            styles['axis-text'],
            order % 2 === 1 && order !== shown.length - 1 && styles['x-minor'],
          )}
          style={{ insetInlineStart: `${String(at(index))}%` }}
        >
          {categories[index]}
        </span>
      ))}
    </div>
  );
}

/** Horizontal gridlines at each tick (in the plot's 0–100 box). */
export function GridLines({ ticks }: { readonly ticks: readonly number[] }) {
  const top = ticks.at(-1) ?? 0;
  return ticks.map((tick) => {
    const y = yOf(tick, top);
    return <line key={tick} className={styles['grid-line']} x1="0" x2="100" y1={y} y2={y} strokeWidth={1} />;
  });
}

interface DataTableProps {
  /** Column headers after the first (series names, or the value column). */
  readonly columns: readonly { readonly id: string; readonly label: ReactNode }[];
  readonly rows: readonly { readonly id: string; readonly label: ReactNode; readonly values: readonly number[] }[];
  readonly firstColumn: CopyText;
  readonly format?: ValueFormat | undefined;
}

/**
 * The chart's figures as a table, visually hidden: screen readers get exact values and can move by row and
 * column, while sighted users read the marks. Named by the enclosing Tile's title. The clipped box is a wrapper,
 * not the table: a table never shrinks below its columns, so a hidden table of many series spilled past a phone's
 * width and the whole page scrolled sideways (the Spending tab's six systems at 320 px).
 */
export function DataTable({ columns, rows, firstColumn, format }: DataTableProps) {
  const titleId = useTileTitleId();
  return (
    <div className={hidden['visually-hidden']}>
      <table aria-labelledby={titleId}>
        <thead>
          <tr>
            <th scope="col">{firstColumn}</th>
            {columns.map((column) => (
              <th key={column.id} scope="col">
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <th scope="row">{row.label}</th>
              {row.values.map((value, index) => (
                <td key={columns[index]?.id ?? index}>{formatValue(value, format)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
