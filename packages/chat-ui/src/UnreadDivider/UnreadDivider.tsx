/**
 * UnreadDivider — "New messages" before the first unread message, in the accent ink (a small cue, not a fill). Props
 * and when to use it: ../../types.ts. A `separator` named by its words.
 */
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { UnreadDividerProps } from '@cuckcode/ui/internal/types.ts';
import { cx } from '@cuckcode/ui/internal/lib/cx.ts';
import { formatCount, pluralForm } from '@cuckcode/ui/internal/Chat/format.ts';
import styles from '../divider.module.css';

export function UnreadDivider({ count }: UnreadDividerProps) {
  const t = useCopy();
  const label =
    count === undefined
      ? t('ui.chat.unread.label')
      : pluralForm(count) === 'one'
        ? t('ui.chat.unread.count.one', { count: formatCount(count) })
        : t('ui.chat.unread.count.other', { count: formatCount(count) });
  return (
    <div
      role="separator"
      aria-label={label}
      className={cx(styles['divider'], styles['unread'])}
      data-ui="unread-divider"
    >
      <span className={styles['label']}>{label}</span>
    </div>
  );
}
