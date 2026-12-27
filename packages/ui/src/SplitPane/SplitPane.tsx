/**
 * SplitPane — two panes and the APG window splitter between them (SplitterBase). The separator's value is the
 * primary pane's share of the container, in percent:
 *  - arrows move it a step (the ones along its axis; mirrored in right-to-left text), Shift for a bigger step;
 *  - Home/End go to the minimum and maximum;
 *  - Enter collapses the primary pane (to nothing with `collapsible`, else to its minimum) and restores it;
 *  - a pointer drags it (captured, so a fast drag never loses it); `collapsible` panes snap shut when dragged
 *    below half their minimum.
 * `min`/`max` are percents, layout tokens or a length custom property set in CSS (a rem length grows with the text
 * size), resolved against the measured container (a ResizeObserver keeps them right as the window changes).
 * `onSizeChange` gets the new size after every key press and at the end of a drag, ready to persist. A collapsed
 * pane is `display: none`, so nothing in it stays focusable. On compact layouts CSS stacks the panes (or shows one)
 * and hides the separator.
 *
 * Without a `secondary` (null) only the primary pane shows, at the full size, and there is no separator. The
 * primary pane stays the same element either way, so its content keeps its state (scroll position, focus) when a
 * secondary pane opens beside it and closes again. `withoutSecondary="unwrap"` takes both boxes out of layout then.
 */
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import type { SplitPaneLimit, SplitPaneProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import { readLengthToken } from '../lib/tokens.ts';
import { SplitterBase } from '../primitives/SplitterBase.tsx';
import styles from './SplitPane.module.css';

const STEP = 5;
const BIG_STEP = 20;
const DEFAULT_SIZE = 50;

const LIMIT_TOKENS = {
  rail: '--cc-layout-nav-rail-width',
  sidebar: '--cc-layout-sidebar-width',
  'touch-target': '--cc-layout-touch-target',
  content: '--cc-layout-content-max-width',
} as const;

/** A limit as a percent of a container `extent` px long (0 before the first measurement). */
function toPercent(limit: SplitPaneLimit, extent: number, element: Element | null): number {
  if (limit.endsWith('%')) return Number.parseFloat(limit);
  if (extent <= 0) return 0;
  // A custom property (the split's own CSS, or an ancestor's, sets it) or a layout token, read on the container.
  const property = limit.startsWith('--') ? (limit as `--${string}`) : LIMIT_TOKENS[limit as keyof typeof LIMIT_TOKENS];
  return (readLengthToken(property, element ?? document.documentElement) / extent) * 100;
}

const clamp = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), high);
const round = (value: number): number => Math.round(value * 10) / 10;

export function SplitPane({
  label,
  primary,
  secondary,
  orientation = 'horizontal',
  size: sizeProp,
  defaultSize = DEFAULT_SIZE,
  onSizeChange,
  min: minLimit = '10%',
  max: maxLimit = '90%',
  collapsible = false,
  compact = 'stack',
  withoutSecondary = 'fill',
}: SplitPaneProps) {
  const primaryId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  // The container's length along the split and the limits resolved against it (tokens need the element).
  const [metrics, setMetrics] = useState(() => ({
    extent: 0,
    minimum: toPercent(minLimit, 0, null),
    maximum: toPercent(maxLimit, 0, null),
  }));
  const [ownSize, setOwnSize] = useState(defaultSize);
  const [dragSize, setDragSize] = useState<number | null>(null);
  // The size to restore when Enter re-opens a collapsed pane.
  const restoreRef = useRef<number | null>(null);
  const horizontal = orientation === 'horizontal';

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (container === null) return undefined;
    const measure = (): void => {
      const box = container.getBoundingClientRect();
      const extent = horizontal ? box.width : box.height;
      setMetrics({
        extent,
        minimum: toPercent(minLimit, extent, container),
        maximum: toPercent(maxLimit, extent, container),
      });
    };
    measure();
    // Engines without ResizeObserver (jsdom) keep the first measurement.
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => {
      observer.disconnect();
    };
  }, [horizontal, minLimit, maxLimit]);

  const { extent } = metrics;
  const minimum = clamp(metrics.minimum, 0, 100);
  const maximum = clamp(metrics.maximum, minimum, 100);
  const collapsedSize = collapsible ? 0 : minimum;
  // Collapsed stays collapsed; anything else lives within the limits (which move as the window resizes).
  const within = (value: number): number => (collapsible && value === 0 ? 0 : clamp(value, minimum, maximum));
  const committed = within(sizeProp ?? ownSize);
  const size = dragSize ?? committed;
  const single = secondary === null || secondary === undefined;
  const collapsed = collapsible && size === 0 && !single;

  const commit = (next: number): void => {
    const value = round(next);
    if (sizeProp === undefined) setOwnSize(value);
    if (value !== round(committed)) onSizeChange?.(value);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const step = event.shiftKey ? BIG_STEP : STEP;
    const grow = horizontal ? (rtl ? 'ArrowLeft' : 'ArrowRight') : 'ArrowDown';
    const shrink = horizontal ? (rtl ? 'ArrowRight' : 'ArrowLeft') : 'ArrowUp';
    let next: number | null = null;
    if (event.key === grow) next = clamp((collapsed ? minimum : size) + step, minimum, maximum);
    else if (event.key === shrink) next = collapsed ? 0 : clamp(size - step, minimum, maximum);
    else if (event.key === 'Home') next = minimum;
    else if (event.key === 'End') next = maximum;
    else if (event.key === 'Enter') {
      if (size > collapsedSize) {
        restoreRef.current = size;
        next = collapsedSize;
      } else {
        next = restoreRef.current ?? defaultSize;
      }
    }
    if (next === null) return;
    event.preventDefault();
    commit(next);
  };

  /** The pointer's position as the primary pane's share, collapsing below half the minimum when allowed. */
  const sizeAt = (event: PointerEvent<HTMLDivElement>): number => {
    const container = containerRef.current;
    if (container === null || extent <= 0) return size;
    const box = container.getBoundingClientRect();
    const rtl = getComputedStyle(container).direction === 'rtl';
    const offset = horizontal ? (rtl ? box.right - event.clientX : event.clientX - box.left) : event.clientY - box.top;
    const percent = (offset / extent) * 100;
    if (collapsible && percent < minimum / 2) return 0;
    return clamp(percent, minimum, maximum);
  };

  return (
    <div
      ref={containerRef}
      data-ui="split-pane"
      className={cx(
        styles['split'],
        styles[orientation],
        styles[`compact-${compact}`],
        single && withoutSecondary === 'unwrap' && styles['unwrapped'],
      )}
    >
      <div
        id={primaryId}
        className={cx(styles['pane'], styles['primary'], collapsed && styles['collapsed'])}
        style={{ '--_split-size': `${String(single ? 100 : size)}%` } as CSSProperties}
      >
        {primary}
      </div>
      {single ? null : (
        <SplitterBase
          label={label}
          orientation={horizontal ? 'vertical' : 'horizontal'}
          value={Math.round(size)}
          min={Math.round(collapsedSize)}
          max={Math.round(maximum)}
          controls={primaryId}
          className={styles['splitter']}
          onKeyDown={onKeyDown}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            event.currentTarget.focus();
            setDragSize(sizeAt(event));
          }}
          onPointerMove={(event) => {
            if (dragSize === null) return;
            setDragSize(sizeAt(event));
          }}
          onPointerUp={(event) => {
            if (dragSize === null) return;
            const next = sizeAt(event);
            setDragSize(null);
            if (collapsible && next === 0 && committed > 0) restoreRef.current = committed;
            commit(next);
          }}
          onPointerCancel={() => {
            setDragSize(null);
          }}
        />
      )}
      {single ? null : <div className={cx(styles['pane'], styles['secondary'])}>{secondary}</div>}
    </div>
  );
}
