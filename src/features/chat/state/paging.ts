/**
 * History page sizes (dependency-free, so tests of every kind — e2e included — can import them).
 */
import { brand } from '#brand';
import { MAX_PAGE_LIMIT } from '../../../api/contract/common.ts';

/** The timeline fetches older history when fewer rows than this are above the first visible one … */
export const PREFETCH_ITEMS = 20;
/** … or when less than this many viewports of content are above the view (keep-buffering target). */
export const BUFFER_VIEWPORTS = 2;

/** Rows rendered beyond the viewport when a conversation opens (Virtuoso overscan + a margin). */
export const OVERSCAN_ITEMS = 10;
const MIN_SCREENFUL = 10;

/**
 * "Last screenful": enough of the newest messages to fill the viewport at the minimum row height, plus
 * overscan — clamp(ceil(viewport / minRow) + OVERSCAN_ITEMS, 10, 100).
 */
export function lastScreenfulLimit(viewportHeight: number): number {
  const rows = Math.ceil(Math.max(0, viewportHeight) / brand.layout.minRowEstimatePx) + OVERSCAN_ITEMS;
  return Math.min(MAX_PAGE_LIMIT, Math.max(MIN_SCREENFUL, rows));
}

/** Older pages are fetched at the server's maximum: fewer round trips while scrolling back. */
export const OLDER_PAGE_LIMIT = MAX_PAGE_LIMIT;

/** Viewport height used for page sizing before the timeline has a scroller to measure. */
export function windowViewportHeight(): number {
  if (typeof window === 'undefined') return 0;
  return window.visualViewport?.height ?? window.innerHeight;
}
