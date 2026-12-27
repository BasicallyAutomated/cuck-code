/**
 * TaskCard — a work item at a glance: key and title, badges, small facts, who holds it, live progress
 * (TaskCardProps). Content only: the board or list row around it owns the frame, focus and action.
 */
import type { TaskCardProps } from '../../types.ts';
import { Avatar } from '../../Avatar/Avatar.tsx';
import { Badge } from '../../Badge/Badge.tsx';
import { cx } from '../../lib/cx.ts';
import { ProgressBar } from '../../ProgressBar/ProgressBar.tsx';
import { avatarFields } from '../../lib/avatar-fields.ts';
import { MetaLine } from '../../MetaLine/MetaLine.tsx';
import styles from './TaskCard.module.css';

export function TaskCard({
  itemKey,
  title,
  badges = [],
  meta = [],
  assignee,
  progress,
  layout = 'card',
}: TaskCardProps) {
  return (
    <div className={cx(styles['task-card'], styles[layout])} data-ui="task-card">
      <div className={styles['heading']}>
        {itemKey === undefined ? null : <span className={styles['key']}>{itemKey}</span>}
        <span className={styles['title']}>{title}</span>
      </div>
      {badges.length === 0 ? null : (
        <div className={styles['badges']}>
          {badges.map((badge) => (
            <Badge key={badge.id} {...(badge.tone === undefined ? {} : { tone: badge.tone })}>
              {badge.label}
            </Badge>
          ))}
        </div>
      )}
      {progress == null ? null : (
        <div className={styles['progress']}>
          <ProgressBar
            label={progress.label}
            value={progress.value === null ? null : Math.round(progress.value * 100)}
            size="sm"
          />
        </div>
      )}
      {meta.length === 0 && assignee == null ? null : (
        <div className={styles['footer']}>
          <MetaLine separator="none" items={meta} />
          {assignee == null ? null : (
            <span className={styles['assignee']}>
              <Avatar label={assignee.label} size="sm" {...avatarFields(assignee)} />
            </span>
          )}
        </div>
      )}
    </div>
  );
}
