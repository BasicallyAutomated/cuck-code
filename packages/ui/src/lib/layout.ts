/**
 * Layout classes from the brand breakpoints (min-width, CSS px at the default text size):
 *   compact  <  medium ≤ width  <  expanded ≤ width
 *
 * The breakpoints scale with the root font size (`textScale`: the root's computed size over the CSS default
 * 16 px), like em-based breakpoints: at 200% text a 1280 px window gets the layout of a 640 px one, so doubled
 * text never has to share a desktop's width with a fixed-share sidebar or split (WCAG 1.4.4 and 1.4.10: the
 * content keeps its room). Media queries cannot see a root size set by CSS (their `em` is the initial size), so
 * the scale is read from the root and baked into px queries, and read again when the root size changes.
 *
 * The LayoutController core: a matchMedia-driven store that keeps `html[data-layout]` in sync (CSS modules
 * key off `:global([data-layout=…])`) and serves JS through `getSnapshot`/`subscribe`
 * (useSyncExternalStore-compatible). theme-boot sets the same attribute before first paint, so the
 * values here must stay identical to the ones it computes.
 */

export type LayoutClass = 'compact' | 'medium' | 'expanded';

export interface LayoutBreakpoints {
  /** Min width (px at 16 px text) of the medium layout. */
  readonly medium: number;
  /** Min width (px at 16 px text) of the expanded layout. */
  readonly expanded: number;
}

export const LAYOUT_ATTRIBUTE = 'data-layout';

/** The CSS default font size the breakpoints are written for. */
export const DEFAULT_ROOT_FONT_PX = 16;

/** How much larger than the default the root's text is (1 = 100%); 1 when it cannot be read. */
export function textScale(
  root: Element | null = typeof document === 'undefined' ? null : document.documentElement,
): number {
  if (root === null) return 1;
  const size = Number.parseFloat(getComputedStyle(root).fontSize);
  return Number.isFinite(size) && size > 0 ? size / DEFAULT_ROOT_FONT_PX : 1;
}

/** A breakpoint at `scale`, in px (two decimals: media queries take fractional px). */
function scaled(px: number, scale: number): number {
  return Math.round(px * scale * 100) / 100;
}

export function computeLayout(width: number, breakpoints: LayoutBreakpoints, scale = 1): LayoutClass {
  if (width >= scaled(breakpoints.expanded, scale)) return 'expanded';
  if (width >= scaled(breakpoints.medium, scale)) return 'medium';
  return 'compact';
}

/** Media queries equivalent to `computeLayout` on the viewport width. */
export function layoutQueries(
  breakpoints: LayoutBreakpoints,
  scale = 1,
): { readonly medium: string; readonly expanded: string } {
  return {
    medium: `(min-width: ${String(scaled(breakpoints.medium, scale))}px)`,
    expanded: `(min-width: ${String(scaled(breakpoints.expanded, scale))}px)`,
  };
}

/** Writes the layout class onto `root` (default: <html>). */
export function applyLayout(layout: LayoutClass, root: Element = document.documentElement): void {
  if (root.getAttribute(LAYOUT_ATTRIBUTE) !== layout) root.setAttribute(LAYOUT_ATTRIBUTE, layout);
}

interface MediaQueryListLike {
  readonly matches: boolean;
  addEventListener(type: 'change', listener: () => void): void;
  removeEventListener(type: 'change', listener: () => void): void;
}

export interface LayoutControllerOptions {
  /** Element that receives `data-layout`; null to skip writing it. Default: <html>. */
  readonly root?: Element | null;
  /** Injected for tests; default `window.matchMedia`. */
  readonly matchMedia?: (query: string) => MediaQueryListLike;
  /**
   * The text scale and how to follow it (tests inject both). Default: read from <html> (`textScale`), and
   * followed through a ResizeObserver on a hidden 1rem box, so a text size changed while the app runs (the
   * browser's font size setting) re-lays the app out.
   */
  readonly scale?: () => number;
  readonly observeScale?: (onChange: () => void) => () => void;
}

export interface LayoutController {
  getSnapshot(): LayoutClass;
  /** Listener runs only when the class changes. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /** Detaches the media/resize listeners (the attribute is left as-is). */
  dispose(): void;
}

/**
 * Calls `onChange` when the root font size changes: a hidden box as wide as a rem-sized spacing token resizes with
 * it (any rem token does: only the change matters, the scale itself is read from the root).
 */
function observeRootFontSize(onChange: () => void): () => void {
  if (typeof ResizeObserver === 'undefined') return () => undefined;
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  // CSSOM writes (not a style attribute in markup): allowed by the CSP's style-src 'self'.
  for (const [name, value] of [
    ['position', 'absolute'],
    ['inline-size', 'var(--space-4)'],
    ['block-size', '0'],
    ['overflow', 'hidden'],
    ['visibility', 'hidden'],
    ['pointer-events', 'none'],
  ] as const) {
    probe.style.setProperty(name, value);
  }
  document.body.append(probe);
  let first = true;
  const observer = new ResizeObserver(() => {
    // The first callback reports the initial size, which the controller has already read.
    if (first) {
      first = false;
      return;
    }
    onChange();
  });
  observer.observe(probe);
  return () => {
    observer.disconnect();
    probe.remove();
  };
}

/**
 * Starts tracking immediately and applies the attribute. Two `(min-width)` queries fire only at the
 * breakpoints, unlike a resize listener; without matchMedia it falls back to `resize` + innerWidth. When the
 * text scale changes, the queries are rebuilt for it.
 */
export function createLayoutController(
  breakpoints: LayoutBreakpoints,
  options: LayoutControllerOptions = {},
): LayoutController {
  const root = options.root === undefined ? document.documentElement : options.root;
  // Typed as optional: jsdom and some embedded contexts lack matchMedia even though the DOM lib says otherwise.
  const nativeMatchMedia = (window as { readonly matchMedia?: (query: string) => MediaQueryListLike }).matchMedia;
  const matchMedia = options.matchMedia ?? nativeMatchMedia?.bind(window);
  const readScale = options.scale ?? (() => textScale());
  const listeners = new Set<() => void>();

  let mediaLists: readonly MediaQueryListLike[] = [];
  let read: () => LayoutClass = () => 'compact';
  let current: LayoutClass = 'compact';

  const update = (): void => {
    const next = read();
    if (next === current) return;
    current = next;
    if (root) applyLayout(next, root);
    for (const listener of [...listeners]) listener();
  };

  const detach = (): void => {
    for (const list of mediaLists) list.removeEventListener('change', update);
    mediaLists = [];
    window.removeEventListener('resize', update);
  };

  const attach = (): void => {
    const scale = readScale();
    if (matchMedia) {
      const queries = layoutQueries(breakpoints, scale);
      const medium = matchMedia(queries.medium);
      const expanded = matchMedia(queries.expanded);
      mediaLists = [medium, expanded];
      read = () => (expanded.matches ? 'expanded' : medium.matches ? 'medium' : 'compact');
      for (const list of mediaLists) list.addEventListener('change', update);
    } else {
      read = () => computeLayout(window.innerWidth, breakpoints, scale);
      window.addEventListener('resize', update);
    }
  };

  attach();
  current = read();
  if (root) applyLayout(current, root);

  const stopScale = (options.observeScale ?? observeRootFontSize)(() => {
    detach();
    attach();
    update();
  });

  return {
    getSnapshot: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      detach();
      stopScale();
      listeners.clear();
    },
  };
}

/**
 * Convenience: tracks the layout, applies `html[data-layout]`, and calls `callback` with each new class.
 * Returns the stop function.
 */
export function subscribeLayout(
  breakpoints: LayoutBreakpoints,
  callback: (layout: LayoutClass) => void,
  options: LayoutControllerOptions = {},
): () => void {
  const controller = createLayoutController(breakpoints, options);
  controller.subscribe(() => {
    callback(controller.getSnapshot());
  });
  return () => {
    controller.dispose();
  };
}
