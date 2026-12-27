/**
 * MessageFrame — the row shell of one message (props and when to use it: ../../types.ts).
 *
 * Layout per variant:
 *  - `assistant`: a two-column grid, the mark (a TagEye: the logo, watching while the reply is `busy`) in the first
 *    column spanning the body and the bar;
 *  - `user`: a column at the inline end, the body in the user's bubble;
 *  - `incoming`: the avatar column (empty after a group's first message), then the name, the bubble and the bar;
 *  - `outgoing`: a column at the inline end, the bubble in the user's colours.
 *
 * Render discipline: a plain function of its props (no context, state or effects), so a memoized row that passes
 * stable props re-renders only when they change. The time is formatted from its ISO string on each render, which
 * is cheap (one cached Intl formatter).
 */
import type { MessageFrameProps } from '@cuckcode/ui/internal/types.ts';
import { Avatar } from '@cuckcode/ui/internal/Avatar/Avatar.tsx';
import { TagEye } from '@cuckcode/ui/internal/TagEye/TagEye.tsx';
import { cx } from '@cuckcode/ui/internal/lib/cx.ts';
import hidden from '@cuckcode/ui/internal/primitives/visually-hidden.module.css';
import { Text } from '@cuckcode/ui/internal/Text/Text.tsx';
import { formatMessageTime } from '@cuckcode/ui/internal/Chat/format.ts';
import styles from './MessageFrame.module.css';

export function MessageFrame({
  variant,
  author,
  authorId,
  headingLevel = 2,
  time,
  timeId,
  showTimestamp = true,
  density = 'comfortable',
  mark = 'ink',
  groupStart = true,
  avatar,
  children,
  quote,
  attachments,
  reactions,
  footer,
  actions,
  barVisibility = 'always',
  busy = false,
  markOpens = true,
  entrance = 'none',
}: MessageFrameProps) {
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  const messenger = variant === 'incoming' || variant === 'outgoing';
  // Messenger: the first incoming message of a group shows the name; the rest name themselves invisibly.
  const visibleName = variant === 'incoming' && groupStart;
  const compact = density === 'compact';

  const timeElement =
    time === undefined ? null : (
      <Text as="time" {...(timeId === undefined ? {} : { id: timeId })} size="xs" tone="subtle" dateTime={time}>
        {formatMessageTime(time)}
      </Text>
    );
  const timeShown = timeElement !== null && showTimestamp && !busy;

  return (
    <div
      className={cx(
        styles['frame'],
        styles[variant],
        messenger && styles['messenger'],
        messenger && !groupStart && styles['continued'],
        compact && styles['compact'],
        entrance === 'glide' && styles['glide'],
      )}
      data-ui="message-frame"
    >
      {/* Each message is a section named by its author: headings inside a message start one level down, and
          heading navigation moves between messages. */}
      <Heading id={authorId} className={visibleName ? styles['name'] : hidden['visually-hidden']}>
        {author}
      </Heading>
      {variant === 'assistant' && mark !== 'none' ? (
        <span className={cx(styles['mark'], mark === 'space' && (compact ? styles['space-sm'] : styles['space-md']))}>
          {mark === 'space' ? null : (
            <TagEye size={compact ? 'sm' : 'md'} ink={mark} watching={busy} opens={markOpens} />
          )}
        </span>
      ) : null}
      {variant === 'incoming' ? (
        <span className={styles['avatar']} aria-hidden="true">
          {groupStart && avatar !== undefined ? (
            <Avatar label={author} size={compact ? 'sm' : 'md'} {...avatar} />
          ) : null}
        </span>
      ) : null}
      {quote === undefined ? null : <div className={styles['slot']}>{quote}</div>}
      {children === undefined || children === null ? null : (
        <div className={styles['body']} data-message-content="">
          {children}
        </div>
      )}
      {attachments === undefined ? null : <div className={styles['slot']}>{attachments}</div>}
      {reactions === undefined ? null : <div className={styles['slot']}>{reactions}</div>}
      <div className={cx(styles['bar'], barVisibility === 'quiet' && !busy && styles['quiet'])}>
        {footer}
        {busy ? null : actions}
        {timeElement === null ? null : timeShown ? (
          timeElement
        ) : (
          <span className={hidden['visually-hidden']}>{timeElement}</span>
        )}
      </div>
    </div>
  );
}
