/**
 * The layout class (compact | medium | expanded) for library components that must change STRUCTURE, not just
 * styles, with it (MessageActions moves actions into its More menu on compact). It reads `html[data-layout]`,
 * which the app's LayoutController (and theme-boot, before first paint) keeps in sync with the brand breakpoints,
 * and follows its changes through a MutationObserver: the library cannot import the app's controller, and CSS
 * keys off the same attribute, so the two never disagree. Without the attribute (isolated tests) it is `expanded`.
 */
import { useSyncExternalStore } from 'react';
import { LAYOUT_ATTRIBUTE, type LayoutClass } from './layout.ts';

function read(): LayoutClass {
  const value = document.documentElement.getAttribute(LAYOUT_ATTRIBUTE);
  return value === 'compact' || value === 'medium' ? value : 'expanded';
}

/** One observer for every subscriber (a timeline mounts many rows), created with the first, dropped with the last. */
const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (observer === null) {
    observer = new MutationObserver(() => {
      for (const notify of listeners) notify();
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: [LAYOUT_ATTRIBUTE] });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      observer?.disconnect();
      observer = null;
    }
  };
}

export function useLayoutClass(): LayoutClass {
  return useSyncExternalStore(subscribe, read, () => 'expanded');
}
