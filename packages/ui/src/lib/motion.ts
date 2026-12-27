/**
 * Reduced motion, for script-driven animation (a level meter's requestAnimationFrame loop, the mascot's player). The
 * app resolves it into one root attribute, `data-reduced-motion` (theme-boot and src/theme/personalize-controller.ts:
 * the person's choice in Settings › Accessibility, else the OS), which CSS reads too; without it (a page that never
 * ran theme-boot) the OS preference decides.
 */
import { useSyncExternalStore } from 'react';

const ATTRIBUTE = 'data-reduced-motion';
const QUERY = '(prefers-reduced-motion: reduce)';

const media = (): MediaQueryList | null =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(QUERY) : null;

export function prefersReducedMotion(): boolean {
  if (typeof document === 'undefined') return false;
  const resolved = document.documentElement.getAttribute(ATTRIBUTE);
  if (resolved !== null) return resolved === 'true';
  return media()?.matches ?? false;
}

/** Follows both sources live: the root attribute (a change in Settings) and the OS preference. */
function subscribe(onChange: () => void): () => void {
  const list = media();
  list?.addEventListener('change', onChange);
  const observer =
    typeof MutationObserver === 'function' && typeof document !== 'undefined' ? new MutationObserver(onChange) : null;
  observer?.observe(document.documentElement, { attributes: true, attributeFilter: [ATTRIBUTE] });
  return () => {
    list?.removeEventListener('change', onChange);
    observer?.disconnect();
  };
}

const serverSnapshot = (): boolean => false;

/** `prefersReducedMotion()` as a hook that re-renders when either source changes. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, prefersReducedMotion, serverSnapshot);
}
