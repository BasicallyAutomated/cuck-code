/** Divider — a separator line (hr: implicit role separator; vertical adds aria-orientation). */
import type { DividerProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import styles from './Divider.module.css';

export function Divider({ orientation = 'horizontal' }: DividerProps) {
  return (
    <hr
      aria-orientation={orientation === 'vertical' ? 'vertical' : undefined}
      className={cx(styles['divider'], styles[orientation])}
    />
  );
}
