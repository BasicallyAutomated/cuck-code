/**
 * The lane cards the person hid on this device (2026-11-30: the card was "a dead end" with no way out of it). A
 * card is hidden for its lane in one merge state: when the state changes (a conflict, a failed check, merged) it shows
 * again, because that is news. Kept with the versioned envelope under `STORAGE_KEYS.laneCards`, the newest
 * `MAX_HIDDEN`.
 */
import { useCallback, useSyncExternalStore } from 'react';
import { STORAGE_KEYS } from '../../../../../config/storage-keys.ts';
import type { LaneSummary } from '../../../../api/contract/index.ts';
import { readVersioned, safeLocalStorage, writeVersioned, type SafeStorage } from '../../../../lib/storage.ts';

const VERSION = 1;
const MAX_HIDDEN = 50;

const isList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string');

/** The card's key: its lane in its merge state. */
export const cardKey = (lane: Pick<LaneSummary, 'id' | 'merge'>): string => `${lane.id}:${lane.merge.state}`;

const listeners = new Set<() => void>();
let cache: readonly string[] | null = null;

function hiddenNow(storage: SafeStorage): readonly string[] {
  cache ??= readVersioned(STORAGE_KEYS.laneCards, { version: VERSION, validate: isList, fallback: [], storage });
  return cache;
}

/** Hides the card of `lane` in its current merge state. */
export function hideCard(lane: Pick<LaneSummary, 'id' | 'merge'>, storage: SafeStorage = safeLocalStorage): void {
  const key = cardKey(lane);
  const next = [...hiddenNow(storage).filter((entry) => entry !== key), key].slice(-MAX_HIDDEN);
  cache = next;
  writeVersioned(STORAGE_KEYS.laneCards, VERSION, next, storage);
  for (const listener of listeners) listener();
}

/** Tests: forget what was read, so the next read is the storage's. */
export function resetHiddenCards(): void {
  cache = null;
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Whether `lane`'s card is hidden now, and how to hide it. */
export function useHiddenCard(lane: Pick<LaneSummary, 'id' | 'merge'> | null): {
  readonly hidden: boolean;
  readonly hide: () => void;
} {
  const list = useSyncExternalStore(subscribe, () => hiddenNow(safeLocalStorage));
  const hide = useCallback(() => {
    if (lane !== null) hideCard(lane);
  }, [lane]);
  return { hidden: lane !== null && list.includes(cardKey(lane)), hide };
}
