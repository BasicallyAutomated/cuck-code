/**
 * CallGrid — the layout of a call's tiles (props and when to use it: ../../types.ts). Without `featured`: an even
 * grid whose columns follow `count` (1, 2, then up to 3 on wide screens; one column on compact). With it: the
 * featured tile takes the stage, and the tiles form a strip beside it on wide screens and under it on compact.
 * What scrolls (the grid when the window is too small for its tiles, the strip) is a keyboard-scrollable region
 * named by `label` (ScrollBase): the tiles themselves are not focusable.
 */
import { ScrollBase } from '../../primitives/ScrollBase.tsx';
import type { CallGridProps } from '../../types.ts';
import styles from './CallGrid.module.css';

/** The column count each tile count asks for (the stylesheet caps it by the width). */
function columnsFor(count: number): string {
  if (count <= 1) return '1';
  if (count <= 4) return '2';
  return '3';
}

export function CallGrid({ label, children, count, featured }: CallGridProps) {
  if (featured !== undefined) {
    return (
      <div className={styles['frame']} data-ui="call-grid">
        <div className={styles['staged']}>
          <div className={styles['stage']}>{featured}</div>
          <ScrollBase regionLabel={label} className={styles['strip']}>
            {children}
          </ScrollBase>
        </div>
      </div>
    );
  }
  return (
    <div className={styles['frame']} data-ui="call-grid">
      <ScrollBase regionLabel={label} className={styles['grid']} data-columns={columnsFor(count)}>
        {children}
      </ScrollBase>
    </div>
  );
}
