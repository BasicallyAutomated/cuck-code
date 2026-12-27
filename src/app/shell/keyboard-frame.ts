/**
 * The app's frame while the on-screen keyboard is up (2026-11-30: typing into the chat on a phone, the composer
 * stayed under the keyboard).
 *
 * The frame is fixed to the layout viewport (`inset: 0`, shell.module.css) and the document under it never scrolls
 * (base.css). iOS Safari never shrinks the layout viewport for the keyboard (Android Chrome does, through
 * `interactive-widget=resizes-content` in index.html): only the VISUAL viewport shrinks, so the bottom of the frame,
 * the composer with it, is drawn under the keyboard, and with the document locked the browser may not pan far enough
 * (or at all) to show the field. So while the visual viewport shows less than the layout viewport, the frame is
 * exactly what the screen shows: its top at the visual viewport's `offsetTop` (where a pan the browser made put it),
 * its height the visual viewport's. Everything at the frame's bottom (the composer, bottom tabs) sits right above the
 * keyboard, whichever field has focus, and the whole frame is back once the keyboard is gone.
 *
 * Never while pinch-zoomed (`scale` not 1: a zoomed visual viewport is smaller too, and must not shrink the frame),
 * nor with a hardware keyboard or none (the visual viewport is the layout viewport). Inside a frame (the hub's
 * page), the visual viewport is the frame's own and always whole: the hub sizes the frame to the keyboard instead.
 */
import { useLayoutEffect, type RefObject } from 'react';

/** The parts of `window.visualViewport` the fit reads (a fake in tests). */
export interface FitViewport {
  readonly height: number;
  readonly offsetTop: number;
  readonly scale: number;
}

/** The frame's box in the layout viewport while something covers the bottom of the screen. */
export interface KeyboardFrame {
  readonly top: number;
  readonly height: number;
}

/**
 * The frame's box, or null for the normal one (`inset: 0`). `layoutHeight` is the layout viewport's height: the larger
 * of `innerHeight` and the root's `clientHeight` (a browser that shrinks one of them for the keyboard keeps the other).
 */
export function keyboardFrame(viewport: FitViewport | null, layoutHeight: number): KeyboardFrame | null {
  if (viewport === null || !(viewport.height > 0) || Math.abs(viewport.scale - 1) > 0.01) return null;
  const top = Math.max(0, viewport.offsetTop);
  if (top < 1 && viewport.height >= layoutHeight - 1) return null;
  return { top: Math.round(top), height: Math.floor(viewport.height) };
}

const TOP = '--_frame-top';
const HEIGHT = '--_frame-height';
const BOTTOM = '--_frame-bottom';

/** Input types that raise no keyboard. */
const NO_KEYBOARD = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/** A field the on-screen keyboard is for (a text field, a text area, an editor), not a button or the page. */
function isTextEntry(element: Element | null): element is HTMLElement {
  if (element instanceof HTMLTextAreaElement) return !element.readOnly;
  if (element instanceof HTMLInputElement) return !element.readOnly && !NO_KEYBOARD.has(element.type);
  return element instanceof HTMLElement && element.isContentEditable;
}

/**
 * Brings the focused field back into the frame after the frame changed size, when it is no longer inside it: a page
 * whose floor is taller than what the keyboard leaves (the Code tab's, `dvh` based, and `dvh` never shrinks for the
 * keyboard) scrolls inside the frame, and the field at its bottom would be under the frame's bottom. Only the scrollers
 * inside the frame move (the document under it has nothing to scroll), only as far as needed, and only on a size
 * change: never while the person scrolls the page themselves. The field is revealed with the controls around it. Also
 * inside a frame (the hub's page), whose own window shrinks when the hub fits it to the keyboard.
 */
function revealFocusedField(frame: HTMLElement): void {
  const field = document.activeElement;
  if (!isTextEntry(field) || !frame.contains(field)) return;
  const bounds = frame.getBoundingClientRect();
  // The field with the controls around it (a composer's send button and toolbar): its largest ancestor that is at
  // most half the frame and not a scroller itself.
  let target: HTMLElement = field;
  for (let node = field.parentElement; node !== null && node !== frame; node = node.parentElement) {
    if (node.getBoundingClientRect().height > bounds.height / 2) break;
    if (node.scrollHeight > node.clientHeight + 1 && getComputedStyle(node).overflowY !== 'visible') break;
    target = node;
  }
  const box = target.getBoundingClientRect();
  if (box.height > bounds.height || (box.top >= bounds.top && box.bottom <= bounds.bottom)) return;
  target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/**
 * Keeps the frame `ref` names on the screen's visible part (`data-keyboard`, `--_frame-top`, `--_frame-height`,
 * `--_frame-bottom`; the rule is shell.module.css): on every change of the visual viewport (the keyboard opening or
 * closing, its predictive bar, a rotation, a pan, a zoom), and again a frame later (iOS reports a visual viewport that
 * is still moving in the event itself). Whenever the frame's size changes, the focused field is kept in it
 * (`revealFocusedField`).
 */
export function useKeyboardFrame(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const element = ref.current;
    const viewport = typeof window === 'undefined' ? null : (window.visualViewport ?? null);
    if (element === null || viewport === null) return undefined;
    let frame = 0;
    let reveal = 0;
    const clear = (): void => {
      delete element.dataset['keyboard'];
      element.style.removeProperty(TOP);
      element.style.removeProperty(HEIGHT);
      element.style.removeProperty(BOTTOM);
    };
    const update = (): void => {
      const box = keyboardFrame(viewport, Math.max(window.innerHeight, document.documentElement.clientHeight));
      if (box === null) {
        if ('keyboard' in element.dataset) clear();
        return;
      }
      element.style.setProperty(TOP, `${String(box.top)}px`);
      element.style.setProperty(HEIGHT, `${String(box.height)}px`);
      element.style.setProperty(BOTTOM, 'auto');
      element.dataset['keyboard'] = '';
    };
    const again = (): void => {
      update();
      if (frame !== 0) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    update();
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            // A frame later: once the page inside has laid itself out in the new size (its own scrollers bounded).
            if (reveal !== 0) return;
            reveal = window.requestAnimationFrame(() => {
              reveal = 0;
              revealFocusedField(element);
            });
          });
    observer?.observe(element);
    viewport.addEventListener('resize', again);
    viewport.addEventListener('scroll', again);
    window.addEventListener('resize', again);
    return () => {
      viewport.removeEventListener('resize', again);
      viewport.removeEventListener('scroll', again);
      window.removeEventListener('resize', again);
      observer?.disconnect();
      if (frame !== 0) window.cancelAnimationFrame(frame);
      if (reveal !== 0) window.cancelAnimationFrame(reveal);
      clear();
    };
  }, [ref]);
}
