/**
 * CountBadge — an unread or pending count in a small pill, capped at "99+". The digits are decoration for
 * assistive technology, which reads the worded description with the real count instead ("120 unread"). Nothing
 * renders for a count of 0 or less. Its look is the NavItem badge's, so counts read the same everywhere.
 */
import type { CountBadgeProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import { BADGE_MAX, formatBadgeCount, unreadDescription } from '../lib/count.ts';
import hidden from '../primitives/visually-hidden.module.css';
import styles from './CountBadge.module.css';

export function CountBadge({ count, max = BADGE_MAX, description, tone = 'accent' }: CountBadgeProps) {
  if (!(count > 0)) return null;
  return (
    <span className={cx(styles['count-badge'], styles[tone])} data-ui="count-badge">
      <span className={styles['digits']} aria-hidden="true">
        {formatBadgeCount(count, max)}
      </span>
      <span className={hidden['visually-hidden']}>{description ?? unreadDescription(count)}</span>
    </span>
  );
}
