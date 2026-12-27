/**
 * CompareGrid — equal columns of ColumnPanels side by side (two or three), one column on compact layouts, each
 * column as tall as the tallest. A group named by `label`.
 */
import type { CompareGridProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import styles from './CompareGrid.module.css';

export function CompareGrid({ label, children, columns = 2 }: CompareGridProps) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cx(styles['compare-grid'], columns === 3 ? styles['three'] : styles['two'])}
      data-ui="compare-grid"
    >
      {children}
    </div>
  );
}
