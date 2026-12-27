/** Badge — a short status or count chip. Numbers are formatted for the catalog locale. */
import { LOCALE } from '../strings/locale.ts';
import type { BadgeProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import styles from './Badge.module.css';

const numberFormat = new Intl.NumberFormat(LOCALE);

export function Badge({ children, tone = 'neutral' }: BadgeProps) {
  return (
    <span className={cx(styles['badge'], styles[tone])} data-ui="badge">
      {typeof children === 'number' ? numberFormat.format(children) : children}
    </span>
  );
}
