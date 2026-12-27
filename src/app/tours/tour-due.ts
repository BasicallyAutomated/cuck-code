/**
 * Whether a tour has the screen or is about to (TourHost publishes it): one is showing, one is due on this page and
 * waits for its anchors or for a dialog to close, or whose tours are due is not known yet (the person is still being
 * read). What opens over the page by itself (What's new, src/app/help/HelpHost.tsx) waits while it is true, so it
 * never opens under a tour's card and the tour's Escape never leaves it behind. False where no TourHost runs
 * (capability `tours.enabled` off; dev and e2e builds without `?tours`).
 */
import { useSyncExternalStore } from 'react';

let due = false;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** TourHost only (in a layout effect, so the effects of the same commit already read it). */
export function setTourDue(next: boolean): void {
  if (next === due) return;
  due = next;
  for (const listener of [...listeners]) listener();
}

/** Its value now: what an effect deciding to open something reads (its render may predate the last change). */
export const tourDue = (): boolean => due;

/** Its value, re-rendering when it changes. */
export function useTourDue(): boolean {
  return useSyncExternalStore(subscribe, tourDue, tourDue);
}
