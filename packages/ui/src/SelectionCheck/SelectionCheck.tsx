/**
 * SelectionCheck — the check box of a multi-select list row (SelectionCheckProps). Drawn for pointers: the row's
 * list toggles the row when it is clicked (`data-list-toggle`), and keyboard and assistive technology use the row's
 * own selected state, so the box is hidden from them.
 */
import type { SelectionCheckProps } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { cx } from '../lib/cx.ts';
import styles from './SelectionCheck.module.css';

export function SelectionCheck({ checked }: SelectionCheckProps) {
  return (
    <span className={styles['target']} data-list-toggle="" data-ui="selection-check" aria-hidden="true">
      <span className={cx(styles['box'], checked && styles['checked'])}>
        {checked ? <Icon name="check" size="sm" /> : null}
      </span>
    </span>
  );
}
