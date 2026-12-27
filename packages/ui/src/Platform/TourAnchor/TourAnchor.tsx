/**
 * TourAnchor — a box-less wrapper (`display: contents`) carrying `data-tour-anchor`, so `Tour` can find what a step
 * points at: the first element inside it. It changes neither layout nor the accessibility tree.
 */
import type { TourAnchorProps } from '../../types.ts';
import styles from './TourAnchor.module.css';

export function TourAnchor({ id, children }: TourAnchorProps) {
  return (
    <div className={styles['tour-anchor']} data-tour-anchor={id}>
      {children}
    </div>
  );
}
