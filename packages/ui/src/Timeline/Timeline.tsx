/**
 * Timeline — the history of one thing, in the order given: each event has its time at the start (a <time>), a
 * toned node on a connector line, then its title and an optional detail. A node with an `icon` is a larger toned
 * disc holding the icon; without one it is ActivityList's dot. The tone only echoes the words.
 *
 * Relationship to ActivityList: Timeline EXTENDS it. Its events are ActivityList items plus an optional icon, so a
 * feed moves between them without changing its data. ActivityList stays the compact, newest-first feed inside a
 * dashboard Tile (time under the title, no icons); Timeline is for a page or a panel.
 */
import type { TimelineProps } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { cx } from '../lib/cx.ts';
import { formatInstant } from '../lib/instant-format.ts';
import styles from './Timeline.module.css';

export function Timeline({ items, label, timeFormat = 'dateTime' }: TimelineProps) {
  return (
    <ol className={styles['timeline']} aria-label={label} data-ui="timeline">
      {items.map((item) => (
        <li key={item.id} className={cx(styles['event'], item.icon !== undefined && styles['with-icon'])}>
          <time className={styles['time']} dateTime={item.at}>
            {formatInstant(item.at, timeFormat)}
          </time>
          <span className={styles['rail']} aria-hidden="true">
            <span
              className={cx(
                styles['node'],
                item.icon === undefined ? styles['dot'] : styles['badge'],
                styles[item.tone ?? 'neutral'],
              )}
            >
              {item.icon === undefined ? null : <Icon name={item.icon} size="sm" />}
            </span>
          </span>
          <div className={styles['content']}>
            <span className={styles['title']}>{item.title}</span>
            {item.detail === undefined ? null : <span className={styles['detail']}>{item.detail}</span>}
          </div>
        </li>
      ))}
    </ol>
  );
}
