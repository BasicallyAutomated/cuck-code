/**
 * ActivityList — recent events, newest first: a toned dot on a quiet vertical line, the title, an optional detail
 * and the time (a short date and time in the catalog's locale, in a <time> element).
 */
import type { ActivityListProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import { formatInstant } from '../lib/instant-format.ts';
import styles from './ActivityList.module.css';

export function ActivityList({ items }: ActivityListProps) {
  return (
    <ol className={styles['list']} data-ui="activity-list">
      {items.map((item) => (
        <li key={item.id} className={styles['item']}>
          <span className={cx(styles['dot'], styles[item.tone ?? 'neutral'])} aria-hidden="true" />
          <div className={styles['content']}>
            <span className={styles['title']}>{item.title}</span>
            {item.detail === undefined ? null : <span className={styles['detail']}>{item.detail}</span>}
            <time className={styles['time']} dateTime={item.at}>
              {formatInstant(item.at)}
            </time>
          </div>
        </li>
      ))}
    </ol>
  );
}
