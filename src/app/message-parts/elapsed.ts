/**
 * How long something running has been at it, ticking each second (2026-11-25, the owner: a turn that sits still reads
 * as stuck). Shared by the reasoning block ("Thinking… 0:12") and the Code tab's status line ("Running npm install…
 * 0:40"). One ticker for the page (it runs only while something is timed), read with useSyncExternalStore.
 */
import { useState, useSyncExternalStore } from 'react';

/** How often a running elapsed time ticks. */
export const ELAPSED_TICK_MS = 1000;

const listeners = new Set<() => void>();
let ticker: ReturnType<typeof setInterval> | undefined;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  ticker ??= setInterval(() => {
    for (const each of listeners) each();
  }, ELAPSED_TICK_MS);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && ticker !== undefined) {
      clearInterval(ticker);
      ticker = undefined;
    }
  };
}

/** The clock in whole ticks (the same value until the next tick, as useSyncExternalStore needs). */
const tickNow = (): number => Math.floor(Date.now() / ELAPSED_TICK_MS) * ELAPSED_TICK_MS;
const clockNow = (): number => Date.now();
const noSubscribe = (): (() => void) => () => undefined;

/**
 * Milliseconds since `key` became what it is now (or since `since`, this page's clock, when given), ticking each
 * second; null while `key` is null. A new key starts again from zero.
 */
export function useElapsed(key: string | null, since?: number): number | null {
  const [start, setStart] = useState(() => ({ key, at: clockNow() }));
  // A new key starts its time now (state from the previous render, React's "adjusting state" pattern).
  if (start.key !== key) setStart({ key, at: clockNow() });
  const now = useSyncExternalStore(key === null ? noSubscribe : subscribe, tickNow);
  if (key === null) return null;
  return Math.max(0, now - (since ?? start.at));
}
