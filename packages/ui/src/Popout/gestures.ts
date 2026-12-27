/**
 * The trigger gestures Base UI's Popover.Trigger does not have, as props to merge onto the trigger element:
 *  - `focus`: keyboard focus (`:focus-visible`) opens it; a pointer press does not (that is `click`'s job);
 *  - `long-press`: a touch or pen held still for `longPressMs` opens it at the touch point; the click that the
 *    release would cause is swallowed, so it does not toggle it closed again;
 *  - `context`: a right click opens it at the pointer; Shift+F10 or the Menu key at the trigger's start corner.
 * Each calls `open(point?)`; the Popout keeps the point as the anchor.
 */
import type { KeyboardEvent, MouseEvent, PointerEvent } from 'react';
import { useEffect, useRef } from 'react';
import type { OverlayPoint } from '../Overlay/anchor.ts';
import type { PopoutTrigger } from './presets.ts';

/** How far (CSS px) a held touch may drift before it counts as a scroll, not a long press. */
const LONG_PRESS_SLOP = 10;

export interface GestureProps {
  onFocus?: (event: { currentTarget: Element }) => void;
  onPointerDown?: (event: PointerEvent) => void;
  onPointerMove?: (event: PointerEvent) => void;
  onPointerUp?: () => void;
  onPointerCancel?: () => void;
  onClickCapture?: (event: MouseEvent) => void;
  onContextMenu?: (event: MouseEvent) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
}

export function useTriggerGestures(
  triggers: readonly PopoutTrigger[],
  longPressMs: number,
  open: (point?: OverlayPoint) => void,
): GestureProps {
  const press = useRef<{ x: number; y: number; timer: number } | null>(null);
  const swallowClick = useRef(false);
  useEffect(
    () => () => {
      if (press.current !== null) clearTimeout(press.current.timer);
    },
    [],
  );
  const props: GestureProps = {};
  if (triggers.includes('focus')) {
    props.onFocus = (event) => {
      if (event.currentTarget.matches(':focus-visible')) open();
    };
  }
  if (triggers.includes('long-press')) {
    const cancel = (): void => {
      if (press.current !== null) clearTimeout(press.current.timer);
      press.current = null;
    };
    props.onPointerDown = (event) => {
      // A release after a long press may raise no click at all: the next press starts clean.
      swallowClick.current = false;
      if (event.pointerType === 'mouse') return;
      const { clientX: x, clientY: y } = event;
      cancel();
      press.current = {
        x,
        y,
        timer: window.setTimeout(() => {
          press.current = null;
          swallowClick.current = true;
          open({ x, y });
        }, longPressMs),
      };
    };
    props.onPointerMove = (event) => {
      const start = press.current;
      if (start !== null && Math.hypot(event.clientX - start.x, event.clientY - start.y) > LONG_PRESS_SLOP) cancel();
    };
    props.onPointerUp = cancel;
    props.onPointerCancel = cancel;
    props.onClickCapture = (event) => {
      if (!swallowClick.current) return;
      swallowClick.current = false;
      event.preventDefault();
      event.stopPropagation();
    };
  }
  if (triggers.includes('context')) {
    props.onContextMenu = (event) => {
      event.preventDefault();
      // A long press on touch raises contextmenu too; it already opened.
      if (swallowClick.current) return;
      open({ x: event.clientX, y: event.clientY });
    };
    props.onKeyDown = (event) => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
      event.preventDefault();
      const box = event.currentTarget.getBoundingClientRect();
      const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
      open({ x: rtl ? box.right : box.left, y: box.bottom });
    };
  }
  return props;
}
