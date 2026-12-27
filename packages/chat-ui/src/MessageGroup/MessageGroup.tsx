/**
 * MessageGroup — a short list of messages, grouped by author and time (props and when to use it: ../../types.ts).
 * Each group is a plain block (no role: every message is already a named section); messages inside a group sit
 * close together and groups are separated by the usual space. `children` renders each message, told whether it
 * starts or ends its group.
 */
import type { MessageGroupItem, MessageGroupProps } from '@cuckcode/ui/internal/types.ts';
import { cx } from '@cuckcode/ui/internal/lib/cx.ts';
import { groupMessages, MESSAGE_GROUP_MINUTES } from './grouping.ts';
import styles from './MessageGroup.module.css';

export function MessageGroup<T extends MessageGroupItem>({
  items,
  withinMinutes = MESSAGE_GROUP_MINUTES,
  density = 'comfortable',
  children,
}: MessageGroupProps<T>) {
  const groups = groupMessages(items, withinMinutes);
  return (
    <div className={cx(styles['groups'], density === 'compact' && styles['compact'])} data-ui="message-group">
      {groups.map((group) => (
        <div key={group[0]?.id} className={styles['group']}>
          {group.map((item, index) => (
            <div key={item.id} className={styles['item']}>
              {children(item, { groupStart: index === 0, groupEnd: index === group.length - 1 })}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
