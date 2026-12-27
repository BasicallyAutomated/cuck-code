/**
 * FolderGrid — cards and drop targets (folders) in one responsive grid; a mouse or pen drags a card onto a target
 * (props and when to use it: ../types.ts › FolderGridProps).
 *
 * Pointer only, on plain pointer events (never HTML drag and drop, which behaves differently inside frames): a press on
 * a card that travels a few pixels picks it up and captures the pointer on the card's cell, so the cell keeps hearing
 * the drag wherever the pointer goes (nothing reflows during a drag, so the capture is never lost). The target under
 * the pointer is found with `elementsFromPoint` on the grid's own document. A chip with the card's name follows the
 * pointer (moved through its style, never a re-render per move); the grid re-renders only when the card is picked up,
 * when the target under it changes and when it is dropped. Near the scrolling area's top or bottom edge a frame loop
 * scrolls it along. Releasing over a target calls `onMove`; releasing elsewhere, Escape or a cancelled pointer puts the
 * card back. The click that ends a drag is swallowed so the card does not open. Touch, a press on a menu button and a
 * press in a field never drag: the caller's "Move to…" menu item is the way there.
 */
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { useEffectEvent } from '../lib/use-effect-event.ts';
import type { FolderGridItem, FolderGridProps, FolderGridTarget } from '../types.ts';
import { cx } from '../lib/cx.ts';
import { DragCellBase } from '../primitives/DragCellBase.tsx';
import styles from './FolderGrid.module.css';

/** Pixels a pointer must travel with the button down before a press becomes a drag. */
const DRAG_THRESHOLD = 6;
/** How close to the scrolling area's top or bottom (px) the pointer scrolls it, and the fastest step per frame. */
const EDGE = 56;
const MAX_STEP = 18;
/** Where the chip sits from the pointer (px). */
const CHIP_OFFSET = 14;

/** Presses that are someone's control, never a drag: a menu button, a field. */
const NOT_A_DRAG = '[aria-haspopup], input, textarea, select, [contenteditable="true"]';

interface Press {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly pointerId: number;
}

/** The nearest ancestor that scrolls vertically, or the document's scroller. */
function scrollerOf(element: HTMLElement): HTMLElement {
  const doc = element.ownerDocument;
  const view = doc.defaultView;
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    const overflowY = view?.getComputedStyle(node).overflowY ?? '';
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node;
  }
  return (doc.scrollingElement as HTMLElement | null) ?? doc.documentElement;
}

export function FolderGrid<T extends FolderGridItem, F extends FolderGridTarget>({
  label,
  targets,
  items,
  renderTarget,
  renderItem,
  onMove,
}: FolderGridProps<T, F>) {
  const [held, setHeld] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const press = useRef<Press | null>(null);
  /** The held card, known at once (a fast drag's release can come before the render that `held` waits for). */
  const heldRef = useRef<string | null>(null);
  const overRef = useRef<string | null>(null);
  const point = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const suppressClick = useRef(false);
  const list = useRef<HTMLUListElement>(null);
  const chip = useRef<HTMLDivElement>(null);
  const heldItem = held === null ? undefined : items.find((item) => item.id === held);

  /** Puts the chip by the pointer, from the inline start edge (logical, so a right-to-left page mirrors it). */
  const placeChip = (): void => {
    const element = chip.current;
    const view = element?.ownerDocument.defaultView;
    if (element === null || view === null || view === undefined) return;
    const rtl = view.getComputedStyle(element).direction === 'rtl';
    const fromStart = rtl ? view.innerWidth - point.current.x : point.current.x;
    element.style.setProperty('inset-inline-start', `${String(fromStart + CHIP_OFFSET)}px`);
    element.style.setProperty('inset-block-start', `${String(point.current.y + CHIP_OFFSET)}px`);
  };
  useLayoutEffect(() => {
    if (held !== null) placeChip();
  });

  const targetAt = (x: number, y: number): string | null => {
    const root = list.current;
    if (root === null) return null;
    const found = root.ownerDocument
      .elementsFromPoint(x, y)
      .map((element) => element.closest<HTMLElement>('[data-folder-grid-target]'))
      .find((element) => element !== null && root.contains(element));
    return found?.dataset['folderGridTarget'] ?? null;
  };

  const setTarget = (id: string | null): void => {
    if (overRef.current === id) return;
    overRef.current = id;
    setOver(id);
  };

  const end = (): void => {
    press.current = null;
    heldRef.current = null;
    overRef.current = null;
    setHeld(null);
    setOver(null);
  };

  const onPointerDown = (event: PointerEvent<HTMLLIElement>, item: T): void => {
    if (onMove === undefined || event.button !== 0 || event.pointerType === 'touch') return;
    if (event.target instanceof Element && event.target.closest(NOT_A_DRAG) !== null) return;
    press.current = { id: item.id, x: event.clientX, y: event.clientY, pointerId: event.pointerId };
    // A drag that ended off its card fired no click to swallow: a new press must not lose its own.
    suppressClick.current = false;
  };

  const onPointerMove = (event: PointerEvent<HTMLLIElement>): void => {
    const start = press.current;
    if (start?.pointerId !== event.pointerId) return;
    point.current = { x: event.clientX, y: event.clientY };
    if (heldRef.current === null) {
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < DRAG_THRESHOLD) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      heldRef.current = start.id;
      setHeld(start.id);
    } else placeChip();
    setTarget(targetAt(event.clientX, event.clientY));
  };

  const onPointerUp = (event: PointerEvent<HTMLLIElement>): void => {
    const start = press.current;
    if (start?.pointerId !== event.pointerId) return;
    if (heldRef.current === null) {
      press.current = null;
      return;
    }
    const targetId = targetAt(event.clientX, event.clientY);
    suppressClick.current = true;
    end();
    if (targetId !== null) onMove?.({ itemId: start.id, targetId });
  };

  const onClickCapture = (event: MouseEvent<HTMLLIElement>): void => {
    if (!suppressClick.current) return;
    suppressClick.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  // While a card is held: Escape puts it back, and the area scrolls when the pointer rests near its edge.
  const dragging = held !== null;
  const cancelOnEscape = useEffectEvent((event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    suppressClick.current = true;
    end();
  });
  const scrollStep = useEffectEvent((): void => {
    const element = list.current;
    if (element === null) return;
    const scroller = scrollerOf(element);
    const doc = element.ownerDocument;
    const whole = scroller === doc.scrollingElement || scroller === doc.documentElement;
    const top = whole ? 0 : scroller.getBoundingClientRect().top;
    const bottom = whole ? (doc.defaultView?.innerHeight ?? 0) : scroller.getBoundingClientRect().bottom;
    const { y } = point.current;
    const step =
      y < top + EDGE
        ? -((top + EDGE - y) / EDGE) * MAX_STEP
        : y > bottom - EDGE
          ? ((y - (bottom - EDGE)) / EDGE) * MAX_STEP
          : 0;
    if (step === 0) return;
    scroller.scrollBy({ top: Math.round(Math.max(-MAX_STEP, Math.min(MAX_STEP, step))) });
    setTarget(targetAt(point.current.x, point.current.y));
  });
  useEffect(() => {
    if (!dragging) return;
    const view = list.current?.ownerDocument.defaultView ?? null;
    if (view === null) return;
    let frame = 0;
    const tick = (): void => {
      scrollStep();
      frame = view.requestAnimationFrame(tick);
    };
    frame = view.requestAnimationFrame(tick);
    const onKey = (event: KeyboardEvent): void => {
      cancelOnEscape(event);
    };
    view.addEventListener('keydown', onKey);
    return () => {
      view.cancelAnimationFrame(frame);
      view.removeEventListener('keydown', onKey);
    };
  }, [dragging]);

  return (
    <>
      <ul
        ref={list}
        className={cx(styles['folder-grid'], dragging && styles['dragging'])}
        aria-label={label}
        data-ui="folder-grid"
      >
        {targets.map((target) => (
          <li
            key={`target-${target.id}`}
            className={cx(styles['cell'], styles['target'], over === target.id && styles['over'])}
            data-folder-grid-target={target.id}
          >
            {renderTarget(target)}
          </li>
        ))}
        {items.map((item) => (
          <DragCellBase
            key={`item-${item.id}`}
            className={cx(
              styles['cell'],
              onMove !== undefined && styles['movable'],
              held === item.id && styles['held'],
            )}
            itemId={item.id}
            onPointerDown={(event) => {
              onPointerDown(event, item);
            }}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={(event) => {
              if (press.current?.pointerId === event.pointerId) end();
            }}
            onLostPointerCapture={(event) => {
              if (heldRef.current !== null && press.current?.pointerId === event.pointerId) end();
            }}
            onClickCapture={onClickCapture}
          >
            {renderItem(item)}
          </DragCellBase>
        ))}
      </ul>
      {heldItem === undefined ? null : (
        <div ref={chip} className={styles['chip']} aria-hidden="true" data-ui="folder-grid-chip">
          {heldItem.label}
        </div>
      )}
    </>
  );
}
