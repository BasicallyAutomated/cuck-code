/** StatusIndicator — a status in words with a toned dot before it. The words carry the status; the dot echoes it. */
import type { StatusIndicatorProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import styles from './StatusIndicator.module.css';

export function StatusIndicator({ children, tone = 'neutral' }: StatusIndicatorProps) {
  return (
    <span className={styles['status']} data-ui="status">
      <span className={cx(styles['dot'], styles[tone])} aria-hidden="true" />
      <span className={styles['text']}>{children}</span>
    </span>
  );
}
