/**
 * EmptyState — nothing to show yet: a spot illustration (or the watcher, or for small spaces an icon), a title,
 * an optional description and an optional action. The watcher looks around once and rests.
 */
import type { EmptyStateProps } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { Illustration } from '../Illustration/Illustration.tsx';
import { Watcher } from '../Watcher/Watcher.tsx';
import styles from './EmptyState.module.css';

export function EmptyState({
  title,
  description,
  illustration = 'empty',
  icon,
  watcher = false,
  action,
}: EmptyStateProps) {
  return (
    <div className={styles['empty']}>
      {icon === undefined && watcher ? (
        <span className={styles['spot']}>
          <Watcher once />
        </span>
      ) : icon === undefined ? (
        <span className={styles['spot']}>
          <Illustration name={illustration} />
        </span>
      ) : (
        <span className={styles['icon']}>
          <Icon name={icon} size="lg" />
        </span>
      )}
      <p className={styles['title']}>{title}</p>
      {description !== undefined ? <p className={styles['description']}>{description}</p> : null}
      {action !== undefined ? <div className={styles['action']}>{action}</div> : null}
    </div>
  );
}
