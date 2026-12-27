/**
 * Motion and visibility for 3D views (light: no 3D code).
 *
 *  - Reduced motion is the library's `usePrefersReducedMotion` (packages/ui/src/lib/motion.ts: the root
 *    `data-reduced-motion` attribute, the person's choice in Settings › Accessibility, else the OS). Under it a 3D
 *    view never turns on its own and the camera jumps instead of gliding
 *    (docs/design-bible/06-shape-elevation-motion.md › Reduced motion).
 *  - `readDurationMs`: a duration token in milliseconds where `element` sits (the generated stylesheet zeroes every
 *    `--duration-*` under reduced motion, so a glide timed by it is instant there too).
 *  - `useDrawing`: whether the view should draw at all — false while it is scrolled out of sight
 *    (IntersectionObserver) or the page is hidden (`visibilitychange`), so an idle tab or a view below the fold
 *    costs no GPU time.
 */
import { useEffect, useState, useSyncExternalStore, type RefObject } from 'react';
import { readTokenValue, type TokenName } from '../../lib/resolved-tokens.ts';

/** A `--duration-*` token in ms (`150ms`, `0.2s`); 0 when it does not resolve. */
export function readDurationMs(element: Element, token: TokenName): number {
  const raw = readTokenValue(element, token);
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return 0;
  return raw.endsWith('ms') ? value : raw.endsWith('s') ? value * 1000 : value;
}

function subscribeVisibility(onChange: () => void): () => void {
  document.addEventListener('visibilitychange', onChange);
  return () => {
    document.removeEventListener('visibilitychange', onChange);
  };
}

const pageVisible = (): boolean => document.visibilityState !== 'hidden';

/** True while `element` is at least partly on screen and the page is visible. */
export function useDrawing(element: RefObject<Element | null>): boolean {
  const visible = useSyncExternalStore(subscribeVisibility, pageVisible, () => true);
  const [inView, setInView] = useState(true);
  useEffect(() => {
    const target = element.current;
    if (target === null || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      const last = entries.at(-1);
      if (last !== undefined) setInView(last.isIntersecting);
    });
    observer.observe(target);
    return () => {
      observer.disconnect();
    };
  }, [element]);
  return visible && inView;
}
