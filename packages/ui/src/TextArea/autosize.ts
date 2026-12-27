/**
 * TextArea auto-grow strategy, decided ONCE per page: `field-sizing: content` where the engine has it (CSS
 * grows the field, no script), otherwise a JS fallback (WebKitGTK 2.50, Safari < 26.2). The fallback is
 * rAF-batched — at most one measurement per frame however fast the user types — and writes only when the
 * height actually changes, so typing never forces a layout of the whole thread per keystroke.
 */
export type AutosizeMode = 'css' | 'js';

let mode: AutosizeMode | undefined;

export function autosizeMode(): AutosizeMode {
  mode ??= typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content') ? 'css' : 'js';
  return mode;
}

/** Test-only: forget the cached decision (each test can stub CSS.supports). */
export function resetAutosizeModeForTests(): void {
  mode = undefined;
}

export interface Autosizer {
  /** Re-measure on the next frame (coalesced). */
  schedule(): void;
  dispose(): void;
}

/** Inline size of a ResizeObserver entry (writing-mode aware where the engine reports box sizes). */
function inlineSizeOf(entry: ResizeObserverEntry): number {
  return entry.borderBoxSize[0]?.inlineSize ?? entry.contentRect.width;
}

/**
 * JS fallback: grow `element` to its content; CSS max-block-size caps it and the field scrolls beyond.
 *
 * Measuring: `scrollHeight` is the content plus padding, never the borders, while the field is sized as a
 * border box (styles/reset.css). Writing `scrollHeight` alone would leave it one border-width pair short, so
 * it would overflow by that much and show a scrollbar on every engine that takes this path. With
 * `height: auto`, `offsetHeight − clientHeight` is exactly the block-axis borders (plus a horizontal
 * scrollbar, which a wrapping textarea never has), read in the same layout as `scrollHeight`.
 *
 * Wrapping depends on the field's width, so an inline-size change (window resize, sidebar toggle, a
 * container query) re-measures too; block-size changes are ignored — they are this script's own writes.
 */
export function createAutosizer(element: HTMLTextAreaElement): Autosizer {
  let frame = 0;
  let lastHeight = '';
  let lastInlineSize = -1;

  const measure = (): void => {
    frame = 0;
    const previous = element.style.height;
    element.style.height = 'auto';
    const borders = element.offsetHeight - element.clientHeight;
    const next = `${String(element.scrollHeight + borders)}px`;
    if (next === lastHeight) {
      element.style.height = previous;
      return;
    }
    lastHeight = next;
    element.style.height = next;
  };

  const schedule = (): void => {
    if (frame !== 0) return;
    frame = requestAnimationFrame(measure);
  };

  // jsdom (unit tests) has no ResizeObserver; every engine on the floor does.
  const observer =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver((entries) => {
          const entry = entries[entries.length - 1];
          if (entry === undefined) return;
          const inlineSize = inlineSizeOf(entry);
          if (inlineSize === lastInlineSize) return;
          // The first callback reports the initial size: the mount already scheduled that measurement.
          const initial = lastInlineSize === -1;
          lastInlineSize = inlineSize;
          if (!initial) schedule();
        });
  observer?.observe(element);

  return {
    schedule,
    dispose() {
      observer?.disconnect();
      if (frame !== 0) cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}
