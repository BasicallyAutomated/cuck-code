/** ActivityFeedItem — who did what, when; the kind icon sits on the actor's avatar (ActivityFeedItemProps). */
import type { ActivityFeedItemProps } from '../../types.ts';
import { Avatar } from '../../Avatar/Avatar.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { avatarFields } from '../../lib/avatar-fields.ts';
import { formatInstant } from '../../lib/instant-format.ts';
import styles from './ActivityFeedItem.module.css';

export function ActivityFeedItem({ actor, summary, detail, at, icon }: ActivityFeedItemProps) {
  return (
    <div className={styles['activity-feed-item']} data-ui="activity-feed-item">
      <span className={styles['avatar']}>
        <Avatar label={actor.label} size="sm" {...avatarFields(actor)} />
        {icon === undefined ? null : (
          <span className={styles['kind']}>
            <Icon name={icon} size="sm" />
          </span>
        )}
      </span>
      <div className={styles['text']}>
        <span className={styles['summary']}>{summary}</span>
        {detail === undefined ? null : <span className={styles['detail']}>{detail}</span>}
        <time className={styles['time']} dateTime={at}>
          {formatInstant(at)}
        </time>
      </div>
    </div>
  );
}
