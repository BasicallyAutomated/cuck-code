/**
 * ZoomStage — the picture surface of the Lightbox: an `<img>` drawn at a zoom and offset its owner controls,
 * with the gestures that change them:
 *  - the wheel zooms around the pointer (a non-passive listener, so the page never scrolls behind it);
 *  - two touch pointers pinch-zoom around their midpoint;
 *  - one pointer drags a zoomed picture (panning), captured so a fast drag never loses it;
 *  - a double click toggles between fitting and 2×.
 * The offset is kept so the picture never leaves the stage entirely. The transform is set through custom
 * properties (`--_zoom`, `--_x`, `--_y`) that the stylesheet applies.
 */
import { useEffect, useRef, type CSSProperties, type PointerEvent } from 'react';
import { useEffectEvent } from '../lib/use-effect-event.ts';
import { cx } from '../lib/cx.ts';
import { constrain, FIT, MIN_ZOOM, zoomAround, type ZoomView } from './zoom.ts';
import styles from './zoom-stage.module.css';

/** Wheel delta (CSS px) per doubling of the zoom. */
const WHEEL_PER_DOUBLING = 400;

export interface ZoomStageProps {
  readonly src: string;
  readonly alt: string;
  readonly view: ZoomView;
  readonly onViewChange: (view: ZoomView) => void;
  readonly className?: string | undefined;
}

export function ZoomStage({ src, alt, view, onViewChange, className }: ZoomStageProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ view: ZoomView; distance: number; x: number; y: number } | null>(null);

  /** A point relative to the stage's centre. */
  const local = (clientX: number, clientY: number): { x: number; y: number; width: number; height: number } => {
    const box = stageRef.current?.getBoundingClientRect();
    if (box === undefined) return { x: 0, y: 0, width: 0, height: 0 };
    return {
      x: clientX - box.left - box.width / 2,
      y: clientY - box.top - box.height / 2,
      width: box.width,
      height: box.height,
    };
  };

  // The wheel listener is native and non-passive (React's is passive, so it could not stop the page scrolling).
  const onWheel = useEffectEvent((event: WheelEvent): void => {
    event.preventDefault();
    const point = local(event.clientX, event.clientY);
    const zoom = view.zoom * 2 ** (-event.deltaY / WHEEL_PER_DOUBLING);
    onViewChange(constrain(zoomAround(view, zoom, point.x, point.y), point.width, point.height));
  });
  useEffect(() => {
    const stage = stageRef.current;
    if (stage === null) return undefined;
    const listener = (event: WheelEvent): void => {
      onWheel(event);
    };
    stage.addEventListener('wheel', listener, { passive: false });
    return () => {
      stage.removeEventListener('wheel', listener);
    };
  }, []);

  const startGesture = (): void => {
    const points = [...pointers.current.values()];
    const [first, second] = points;
    if (first === undefined) {
      gesture.current = null;
      return;
    }
    const x = second === undefined ? first.x : (first.x + second.x) / 2;
    const y = second === undefined ? first.y : (first.y + second.y) / 2;
    const distance = second === undefined ? 0 : Math.hypot(second.x - first.x, second.y - first.y);
    gesture.current = { view, distance, x, y };
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    startGesture();
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const start = gesture.current;
    if (start === null) return;
    const [first, second] = [...pointers.current.values()];
    if (first === undefined) return;
    const { width, height } = local(first.x, first.y);
    if (second !== undefined && start.distance > 0) {
      // Pinch: scale by the change in finger distance, around the starting midpoint, and follow the midpoint.
      const distance = Math.hypot(second.x - first.x, second.y - first.y);
      const mid = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
      const anchor = local(start.x, start.y);
      const zoomed = zoomAround(start.view, start.view.zoom * (distance / start.distance), anchor.x, anchor.y);
      const moved = { ...zoomed, x: zoomed.x + mid.x - start.x, y: zoomed.y + mid.y - start.y };
      onViewChange(constrain(moved, width, height));
    } else if (start.view.zoom > MIN_ZOOM) {
      const moved = { ...start.view, x: start.view.x + first.x - start.x, y: start.view.y + first.y - start.y };
      onViewChange(constrain(moved, width, height));
    }
  };

  const onPointerEnd = (event: PointerEvent<HTMLDivElement>): void => {
    pointers.current.delete(event.pointerId);
    startGesture();
  };

  return (
    // eslint-disable-next-line jsx-a11y-x/no-static-element-interactions -- pointer gestures only (wheel, pinch, drag); their keyboard equivalents are the owner's keys and buttons (Lightbox)
    <div
      ref={stageRef}
      data-ui="zoom-stage"
      data-zoomed={view.zoom > MIN_ZOOM ? '' : undefined}
      className={cx(styles['stage'], className)}
      style={{ '--_zoom': view.zoom, '--_x': `${String(view.x)}px`, '--_y': `${String(view.y)}px` } as CSSProperties}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onDoubleClick={(event) => {
        const point = local(event.clientX, event.clientY);
        const target = view.zoom > MIN_ZOOM ? FIT : zoomAround(view, 2, point.x, point.y);
        onViewChange(constrain(target, point.width, point.height));
      }}
    >
      <img src={src} alt={alt} draggable={false} className={styles['picture']} />
    </div>
  );
}
