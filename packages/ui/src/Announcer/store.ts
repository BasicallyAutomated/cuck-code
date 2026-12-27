/**
 * Announcement bus behind useAnnounce(): one polite and one assertive live region for the whole app (the
 * region renders in UiProvider), so screen readers hear status changes exactly once — completion, stop,
 * errors, "Loaded N earlier messages" — and never per streamed token.
 *
 * Dedupe: an announcement identical (text and politeness) to the previous one within DEDUPE_WINDOW_MS of
 * it is dropped, and the window slides while the repeats continue, so a burst of identical updates (a
 * double-click on Copy, a re-render loop) is spoken once while the same message later is spoken again.
 */
import type { CopyText } from '../strings/copy-text.ts';

export type Politeness = 'polite' | 'assertive';

export interface Announcement {
  /** Increments per delivered announcement; the region keys its text node by it (a new node is announced). */
  readonly id: number;
  readonly message: CopyText;
  readonly politeness: Politeness;
}

export const DEDUPE_WINDOW_MS = 1000;

type Listener = (announcement: Announcement) => void;

const listeners = new Set<Listener>();
let nextId = 1;
let last: { message: string; politeness: Politeness; at: number } | null = null;

export function announce(message: CopyText, politeness: Politeness = 'polite'): void {
  const now = performance.now();
  if (last !== null && last.message === message && last.politeness === politeness && now - last.at < DEDUPE_WINDOW_MS) {
    last.at = now;
    return;
  }
  last = { message, politeness, at: now };
  const announcement: Announcement = { id: nextId++, message, politeness };
  for (const listener of listeners) listener(announcement);
}

export function subscribeAnnouncements(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Test-only: forget the previous announcement so tests do not depend on each other's timing. */
export function resetAnnouncerForTests(): void {
  last = null;
}
