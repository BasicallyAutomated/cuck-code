/** CommentItem — one comment: author, time, kind badge, body and files (CommentItemProps). */
import type { CommentItemProps } from '../../types.ts';
import { Avatar } from '../../Avatar/Avatar.tsx';
import { Badge } from '../../Badge/Badge.tsx';
import { AttachmentTile } from '../../Chat/AttachmentTile/AttachmentTile.tsx';
import { cx } from '../../lib/cx.ts';
import { avatarFields } from '../../lib/avatar-fields.ts';
import { formatInstant } from '../../lib/instant-format.ts';
import styles from './CommentItem.module.css';

export function CommentItem({
  authorName,
  avatar,
  at,
  badge,
  highlight = false,
  children,
  attachments = [],
  onOpenAttachment,
}: CommentItemProps) {
  return (
    <article className={cx(styles['comment-item'], highlight && styles['highlight'])} data-ui="comment-item">
      <Avatar label={avatar.label} size="sm" {...avatarFields(avatar)} />
      <div className={styles['main']}>
        <div className={styles['byline']}>
          <span className={styles['author']}>{authorName}</span>
          <time className={styles['time']} dateTime={at}>
            {formatInstant(at)}
          </time>
          {badge === undefined ? null : (
            <Badge {...(badge.tone === undefined ? {} : { tone: badge.tone })}>{badge.label}</Badge>
          )}
        </div>
        <div className={styles['body']}>{children}</div>
        {attachments.length === 0 ? null : (
          <AttachmentTile
            attachments={attachments}
            {...(onOpenAttachment === undefined ? {} : { onOpen: onOpenAttachment })}
          />
        )}
      </div>
    </article>
  );
}
