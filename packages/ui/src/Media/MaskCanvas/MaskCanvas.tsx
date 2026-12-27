/**
 * MaskCanvas — paint a mask over a picture (props and when to use it: ../../types.ts). The picture and a canvas of
 * its pixel size are stacked and scaled together; strokes go into an offscreen mask, which the visible canvas shows as
 * one even tint in the selection colour (its stylesheet ink, resolved at paint time); the eraser cuts them away. The surface is focusable: arrows move
 * a brush cursor (Shift: further), Space paints where it is (and while held, as it moves). The surface is an application region named by
 * `label` and described by the keyboard hint. `ref` hands out `clear()` and `toBlob()`: the mask as a PNG, white where
 * painted and transparent elsewhere (what image-edit APIs take). `frame` darkens all but a centred crop of that shape.
 */
import { useEffect, useImperativeHandle, useId, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { t } from '../../adapters/strings.ts';
import { cx } from '../../lib/cx.ts';
import { ApplicationSurface } from '../../primitives/ApplicationSurface.tsx';
import hidden from '../../primitives/visually-hidden.module.css';
import type { MaskCanvasProps } from '../../types.ts';
import styles from './MaskCanvas.module.css';

/** Keyboard steps as a share of the picture. */
const STEP = 0.02;
const BIG_STEP = 0.1;
const MIN_BRUSH = 0.02;
const MAX_BRUSH = 0.25;
/** A channel at its full value (the mask's white and opaque). */
const FULL = 255;

interface Point {
  readonly x: number;
  readonly y: number;
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** The crop frame as shares of the picture: the largest centred rectangle of that shape. */
interface Share {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

function frameShare(aspect: number, width: number, height: number): Share {
  const imageAspect = width / height;
  const w = aspect >= imageAspect ? 1 : aspect / imageAspect;
  const h = aspect >= imageAspect ? imageAspect / aspect : 1;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

const percent = (share: number): string => `${String(share * 100)}%`;

function frameBox({ x, y, w, h }: Share): CSSProperties {
  return { left: percent(x), top: percent(y), width: percent(w), height: percent(h) };
}

/** The CSS clip-path function and fill rule the veil uses. */
const CLIP = { shape: 'polygon', rule: 'evenodd' } as const;
/** The whole box, corner to corner and closed. */
const OUTER = ['0 0', '100% 0', '100% 100%', '0 100%', '0 0'] as const;

/** A clip path that keeps everything but the frame (even-odd: the outer box minus the frame). */
function veilOutside({ x, y, w, h }: Share): string {
  const [left, top, right, bottom] = [percent(x), percent(y), percent(x + w), percent(y + h)];
  const inner = [
    [left, top],
    [right, top],
    [right, bottom],
    [left, bottom],
    [left, top],
  ].map((point) => point.join(' '));
  return CLIP.shape + '(' + [CLIP.rule, ...OUTER, ...inner].join(', ') + ')';
}

export function MaskCanvas({
  src,
  alt,
  width,
  height,
  label,
  tool,
  brushSize,
  onChange,
  frame = null,
  interactive = true,
  ref,
}: MaskCanvasProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const hintId = useId();
  const last = useRef<Point | null>(null);
  const painting = useRef(false);
  const [cursor, setCursor] = useState<Point>({ x: 0.5, y: 0.5 });
  const [keyboard, setKeyboard] = useState(false);
  const diameter = Math.min(MAX_BRUSH, Math.max(MIN_BRUSH, brushSize));

  /** The mask itself: an offscreen canvas of the picture's size, opaque where painted (what the handle exports). */
  const maskCanvas = useRef<HTMLCanvasElement | null>(null);
  const mask = (): CanvasRenderingContext2D | null => {
    if (typeof document === 'undefined') return null;
    let element = maskCanvas.current;
    if (element?.width !== width || element.height !== height) {
      element = document.createElement('canvas');
      element.width = width;
      element.height = height;
      maskCanvas.current = element;
    }
    return element.getContext('2d');
  };

  /** Shows the mask on the visible canvas as one even tint: the stylesheet's ink (the selection colour), resolved. */
  const show = (): void => {
    const visible = canvas.current;
    const ctx = visible?.getContext('2d') ?? null;
    const source = maskCanvas.current;
    if (visible === null || ctx === null) return;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, width, height);
    if (source === null) return;
    ctx.drawImage(source, 0, 0);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = getComputedStyle(visible).color;
    ctx.fillRect(0, 0, width, height);
  };

  const stroke = (from: Point, to: Point): void => {
    const ctx = mask();
    if (ctx === null) return;
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    // Any opaque ink will do (only where it is matters): the stylesheet's border colour of the visible canvas.
    const ink = canvas.current === null ? '' : getComputedStyle(canvas.current).borderTopColor;
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = diameter * width;
    ctx.beginPath();
    ctx.moveTo(from.x * width, from.y * height);
    ctx.lineTo(to.x * width, to.y * height);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(to.x * width, to.y * height, (diameter * width) / 2, 0, Math.PI * 2);
    ctx.fill();
    show();
  };

  /** Whether any pixel is painted (read once a stroke ends, not per move). */
  const report = (): void => {
    if (onChange === undefined) return;
    const ctx = mask();
    if (ctx === null) return;
    const { data } = ctx.getImageData(0, 0, width, height);
    let painted = false;
    for (let index = 3; index < data.length; index += 4) {
      if ((data[index] ?? 0) > 0) {
        painted = true;
        break;
      }
    }
    onChange(painted);
  };

  useImperativeHandle(ref, () => ({
    clear() {
      mask()?.clearRect(0, 0, width, height);
      show();
      onChange?.(false);
    },
    toBlob() {
      const source = maskCanvas.current;
      if (source === null) return Promise.resolve(null);
      const out = document.createElement('canvas');
      out.width = width;
      out.height = height;
      const ctx = out.getContext('2d');
      if (ctx === null) return Promise.resolve(null);
      ctx.drawImage(source, 0, 0);
      // Every painted pixel becomes full white, every other stays transparent (the mask convention).
      const pixels = ctx.getImageData(0, 0, width, height);
      const { data } = pixels;
      for (let index = 0; index < data.length; index += 4) {
        const painted = (data[index + 3] ?? 0) > 0 ? FULL : 0;
        data[index] = FULL;
        data[index + 1] = FULL;
        data[index + 2] = FULL;
        data[index + 3] = painted;
      }
      ctx.putImageData(pixels, 0, 0);
      return new Promise((resolve) => {
        out.toBlob((blob) => {
          resolve(blob);
        }, 'image/png');
      });
    },
  }));

  // A new picture starts with an empty mask.
  useEffect(() => {
    maskCanvas.current = null;
    canvas.current?.getContext('2d')?.clearRect(0, 0, width, height);
  }, [src, width, height]);

  const pointOf = (event: PointerEvent<HTMLDivElement>): Point => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: clamp01((event.clientX - box.left) / box.width), y: clamp01((event.clientY - box.top) / box.height) };
  };

  return (
    <div
      className={styles['surface']}
      data-ui="mask-canvas"
      data-tool={tool}
      // A picture is never mirrored: its coordinates (the cursor, the frame) stay left to right in any language.
      dir="ltr"
      style={{ '--_aspect': String(width / height), '--_brush': String(diameter) } as CSSProperties}
    >
      <img className={styles['image']} src={src} alt={alt} draggable={false} />
      {interactive ? (
        <>
          <span id={hintId} className={hidden['visually-hidden']}>
            {t('ui.image.keyboardHint')}
          </span>
          <ApplicationSurface
            label={label}
            describedBy={hintId}
            className={styles['paint']}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              setKeyboard(false);
              painting.current = true;
              const point = pointOf(event);
              last.current = point;
              stroke(point, point);
            }}
            onPointerMove={(event) => {
              if (!painting.current) return;
              const point = pointOf(event);
              stroke(last.current ?? point, point);
              last.current = point;
            }}
            onPointerUp={() => {
              painting.current = false;
              last.current = null;
              report();
            }}
            onPointerCancel={() => {
              painting.current = false;
              last.current = null;
              report();
            }}
            onKeyDown={(event) => {
              const step = event.shiftKey ? BIG_STEP : STEP;
              const moves: Readonly<Record<string, Point>> = {
                ArrowLeft: { x: -step, y: 0 },
                ArrowRight: { x: step, y: 0 },
                ArrowUp: { x: 0, y: -step },
                ArrowDown: { x: 0, y: step },
              };
              const move = moves[event.key];
              if (move !== undefined) {
                event.preventDefault();
                setKeyboard(true);
                const next = { x: clamp01(cursor.x + move.x), y: clamp01(cursor.y + move.y) };
                if (painting.current) stroke(cursor, next);
                setCursor(next);
                return;
              }
              if (event.key === ' ') {
                event.preventDefault();
                setKeyboard(true);
                if (!event.repeat) {
                  painting.current = true;
                  stroke(cursor, cursor);
                }
              }
            }}
            onKeyUp={(event) => {
              if (event.key !== ' ') return;
              painting.current = false;
              report();
            }}
            onBlur={() => {
              if (!painting.current) return;
              painting.current = false;
              report();
            }}
          >
            <canvas ref={canvas} width={width} height={height} className={styles['mask']} />
          </ApplicationSurface>
        </>
      ) : null}
      {frame === null ? null : (
        <>
          <span
            className={styles['veil']}
            aria-hidden="true"
            style={{ clipPath: veilOutside(frameShare(frame, width, height)) }}
          />
          <span className={styles['frame']} aria-hidden="true" style={frameBox(frameShare(frame, width, height))} />
        </>
      )}
      <span
        className={cx(styles['cursor'], keyboard && styles['visible'])}
        aria-hidden="true"
        style={{ left: percent(cursor.x), top: percent(cursor.y) }}
      />
    </div>
  );
}
