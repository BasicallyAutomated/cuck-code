/**
 * The user's analytics consent: `unknown` until they answer, then `granted` or `denied`. Until `granted`, `track()`
 * records nothing.
 *
 * Where the answer lives: its own on-device answer (`app.v1.analytics-consent`, raw), set with
 * `setAnalyticsConsent(answer)` (the Lab's switch, or whatever consent UI a team builds). The consent banner and its
 * record went with the privacy group (L.11).
 */
import { useSyncExternalStore } from 'react';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { storageGet, storageRemove, storageSet } from '../../lib/storage.ts';

export type AnalyticsConsent = 'unknown' | 'granted' | 'denied';

const listeners = new Set<() => void>();

function read(): AnalyticsConsent {
  const stored = storageGet(STORAGE_KEYS.analyticsConsent);
  return stored === 'granted' || stored === 'denied' ? stored : 'unknown';
}

let current: AnalyticsConsent | null = null;

/** The device's own answer. */
const local = {
  get: (): AnalyticsConsent => {
    current ??= read();
    return current;
  },
  set: (next: AnalyticsConsent): void => {
    current = next;
    if (next === 'unknown') storageRemove(STORAGE_KEYS.analyticsConsent);
    else storageSet(STORAGE_KEYS.analyticsConsent, next);
    for (const listener of listeners) listener();
  },
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

export const analyticsConsent = {
  get: local.get,
  set: local.set,
  subscribe: local.subscribe,
  /** Tests: forget the cached answer (the next read goes to storage). */
  reset: (): void => {
    current = null;
  },
};

/** Records the user's answer (a consent banner, a privacy setting). `unknown` asks again. */
export function setAnalyticsConsent(next: AnalyticsConsent): void {
  analyticsConsent.set(next);
}

export function useAnalyticsConsent(): AnalyticsConsent {
  return useSyncExternalStore(analyticsConsent.subscribe, analyticsConsent.get, analyticsConsent.get);
}
