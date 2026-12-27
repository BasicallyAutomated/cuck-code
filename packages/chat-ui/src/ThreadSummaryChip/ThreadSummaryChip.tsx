/**
 * ThreadSummaryChip — the replies hanging off a message, as a button that opens the thread (props and when to use
 * it: ../../types.ts): up to three participants' avatars (decorative), then "3 replies · last reply 5 min. ago".
 * The middle dot is its own catalog key, drawn between the two phrases; the accessible name joins them with a
 * comma instead ("3 replies, last reply 5 min. ago").
 */
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { ThreadSummaryChipProps } from '@cuckcode/ui/internal/types.ts';
import { Avatar } from '@cuckcode/ui/internal/Avatar/Avatar.tsx';
import { Pressable } from '@cuckcode/ui/internal/primitives/Pressable.tsx';
import { formatCount, formatTimeAgo, pluralForm } from '@cuckcode/ui/internal/Chat/format.ts';
import { initialsOf } from '@cuckcode/ui/internal/Chat/person.ts';
import styles from './ThreadSummaryChip.module.css';

const MAX_AVATARS = 3;

export function ThreadSummaryChip({ thread, participants = [], onOpen, now }: ThreadSummaryChipProps) {
  const t = useCopy();
  const count = formatCount(thread.replyCount);
  const replies =
    pluralForm(thread.replyCount) === 'one'
      ? t('ui.chat.thread.replies.one', { count })
      : t('ui.chat.thread.replies.other', { count });
  const last = t('ui.chat.thread.lastReply', { time: formatTimeAgo(thread.lastReplyAt, now) });
  const shown = participants.slice(0, MAX_AVATARS);
  return (
    <Pressable
      appearance="ghost"
      className={styles['chip']}
      aria-label={t('ui.chat.thread.label', { replies, lastReply: last })}
      onClick={onOpen}
    >
      {shown.length > 0 ? (
        <span className={styles['avatars']} aria-hidden="true">
          {shown.map((person) => (
            <Avatar
              key={person.id}
              label={t('ui.chat.person', { name: person.name })}
              initials={person.initials ?? initialsOf(person.name)}
              size="sm"
              {...(person.avatarSrc === undefined ? {} : { src: person.avatarSrc })}
            />
          ))}
        </span>
      ) : null}
      <span className={styles['replies']}>{replies}</span>
      <span className={styles['separator']} aria-hidden="true">
        {t('ui.chat.thread.separator')}
      </span>
      <span className={styles['last']}>{last}</span>
    </Pressable>
  );
}
