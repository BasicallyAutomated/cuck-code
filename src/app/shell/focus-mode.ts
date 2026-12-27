/**
 * Focus mode on compact (A2.40, UI-SPEC § 2.2): inside a conversation or a code session the app's bottom tabs step
 * aside, so the composer sits on the bottom edge and the page's own back control returns. A page asks for it while
 * it shows (`useHideBottomTabs(true)`); the shell reads `useBottomTabsHidden()`. A count, not a flag, so two pages
 * mounted across a transition never leave the tabs hidden after both are gone.
 */
import { useEffect, useSyncExternalStore } from 'react';

let holders = 0;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const hidden = (): boolean => holders > 0;

/** While `on`, the compact layout hides the app's bottom tabs. */
export function useHideBottomTabs(on: boolean): void {
  useEffect(() => {
    if (!on) return undefined;
    holders += 1;
    notify();
    return () => {
      holders -= 1;
      notify();
    };
  }, [on]);
}

/** Whether a page has asked the shell to hide its bottom tabs. */
export function useBottomTabsHidden(): boolean {
  return useSyncExternalStore(subscribe, hidden, () => false);
}
