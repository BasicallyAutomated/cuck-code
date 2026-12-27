/**
 * DashboardGrid — the dashboard layout: Tiles in reading order across four columns on expanded layouts and two on
 * medium and compact; each Tile's `size` says how many it spans. Rows take the height of their tallest tile.
 */
import type { DashboardGridProps } from '../types.ts';
import styles from './DashboardGrid.module.css';

export function DashboardGrid({ children, 'aria-label': label }: DashboardGridProps) {
  return (
    <div
      className={styles['grid']}
      aria-label={label}
      role={label === undefined ? undefined : 'region'}
      data-ui="dashboard-grid"
    >
      {children}
    </div>
  );
}
