/** ActivityFeed — what happened, newest first, then an optional footer (ActivityFeedProps). */
import type { ActivityFeedProps } from '../../types.ts';
import { ActivityFeedItem } from '../ActivityFeedItem/ActivityFeedItem.tsx';
import styles from './ActivityFeed.module.css';

export function ActivityFeed({ label, entries, footer }: ActivityFeedProps) {
  return (
    <div className={styles['activity-feed']} data-ui="activity-feed">
      <ol className={styles['list']} aria-label={label}>
        {entries.map(({ id, ...entry }) => (
          <li key={id}>
            <ActivityFeedItem {...entry} />
          </li>
        ))}
      </ol>
      {footer}
    </div>
  );
}
