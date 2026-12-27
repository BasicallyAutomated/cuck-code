/**
 * ScrollArea — a native scroll container (no JS scrollbars: the global token scrollbars in
 * styles/scrollbars.css style every scroller the same). `focusable` + `label` make it a named,
 * keyboard-scrollable region for content without focusable children; without them the scroller is never
 * a tab stop of its own (its focusable content is).
 *
 * Height contract: it grows with its content unless its parent bounds it — a grid row such as
 * `grid-template-rows: minmax(0, 1fr)` (ShellPage) or a flex column with a definite block size. Inside a
 * fixed-height box with `overflow: hidden` and no such row, it never scrolls and the box clips it.
 */
import type { ScrollAreaProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import { ScrollBase } from '../primitives/ScrollBase.tsx';
import styles from './ScrollArea.module.css';

export function ScrollArea({
  children,
  orientation = 'vertical',
  label,
  focusable = false,
  stickyHeader = false,
  ref,
  onScroll,
}: ScrollAreaProps) {
  const region = focusable && label !== undefined;
  return (
    <ScrollBase
      ref={ref}
      {...(region ? { regionLabel: label } : {})}
      {...(!focusable && label !== undefined ? { 'aria-label': label, role: 'group' } : {})}
      // Not a region: its content brings its own tab stops. Firefox would otherwise add the scroller itself
      // to the Tab order as an extra, unnamed stop.
      {...(region ? {} : { tabIndex: -1 })}
      onScroll={onScroll}
      className={cx(styles['scroll-area'], styles[orientation], stickyHeader && styles['sticky-start'])}
    >
      {children}
    </ScrollBase>
  );
}
