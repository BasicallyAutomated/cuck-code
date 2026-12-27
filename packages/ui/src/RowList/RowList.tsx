/**
 * RowList — a named `ul` of ListRows, hairlines between them (`divided`), or the `empty` line while `isEmpty`.
 */
import type { RowListProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import styles from './RowList.module.css';

export function RowList({ label, children, empty, isEmpty = false, divided = true }: RowListProps) {
  if (isEmpty) {
    return empty === undefined ? null : (
      <p className={styles['empty']} data-ui="row-list">
        {empty}
      </p>
    );
  }
  return (
    <ul aria-label={label} className={cx(styles['row-list'], divided && styles['divided'])} data-ui="row-list">
      {children}
    </ul>
  );
}
