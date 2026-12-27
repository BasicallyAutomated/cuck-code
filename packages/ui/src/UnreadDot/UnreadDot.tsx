/**
 * UnreadDot — the "something is new" mark (props and when to use it: ../types.ts). The dot is decoration; its words
 * are visually hidden beside it, or left to the control it sits on (`label={null}`).
 */
import { t } from '../adapters/strings.ts';
import type { UnreadDotProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import hidden from '../primitives/visually-hidden.module.css';
import styles from './UnreadDot.module.css';

export function UnreadDot({ label, placement = 'inline' }: UnreadDotProps) {
  const words = label === undefined ? t('ui.unreadDot.label') : label;
  return (
    <span className={cx(styles['unread-dot'], styles[placement])} data-ui="unread-dot">
      <span className={styles['dot']} aria-hidden="true" />
      {words === null ? null : <span className={hidden['visually-hidden']}>{words}</span>}
    </span>
  );
}
