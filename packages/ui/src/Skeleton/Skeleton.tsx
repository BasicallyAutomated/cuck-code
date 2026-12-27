/**
 * Skeleton — a placeholder shape while content loads. Always decorative: the enclosing region carries
 * aria-busy and its name (StateView). The pulse uses duration tokens, so reduced motion stills it.
 */
import type { SkeletonProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import styles from './Skeleton.module.css';

export function Skeleton({ shape = 'text', lines = 1, size = 'md' }: SkeletonProps) {
  if (shape !== 'text') {
    return <span aria-hidden="true" className={cx(styles['skeleton'], styles[shape], styles[size])} />;
  }
  const count = Math.max(1, Math.floor(lines));
  return (
    <span aria-hidden="true" className={styles['lines']}>
      {Array.from({ length: count }, (_, index) => (
        <span
          // Placeholder lines have no identity beyond their position.
          key={index}
          className={cx(
            styles['skeleton'],
            styles['text'],
            styles[size],
            index === count - 1 && count > 1 && styles['last'],
          )}
        />
      ))}
    </span>
  );
}
