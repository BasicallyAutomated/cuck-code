/**
 * What chat transcripts hide on this device (./reply-filter.ts says what each kind is): one choice for every chat,
 * kept with the versioned envelope under `STORAGE_KEYS.transcriptFilter`. The transcript provides it to its replies
 * (`ReplyFilterContext`, read by ./ReplyFlow.tsx); nothing provided, everything shows (the Chat tab, the gallery).
 */
import { createContext, useCallback, useSyncExternalStore } from 'react';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { readVersioned, safeLocalStorage, writeVersioned, type SafeStorage } from '../../lib/storage.ts';
import { SHOW_EVERYTHING, TRANSCRIPT_SHOWS, type TranscriptFilter, type TranscriptShow } from './reply-filter.ts';

const VERSION = 1;

const isShows = (value: unknown): value is readonly TranscriptShow[] =>
  Array.isArray(value) && value.every((entry) => (TRANSCRIPT_SHOWS as readonly unknown[]).includes(entry));

/** What a transcript's replies hide (provided by the transcript; absent: nothing). */
export const ReplyFilterContext = createContext<TranscriptFilter>(SHOW_EVERYTHING);

const listeners = new Set<() => void>();
let cache: TranscriptFilter | null = null;

function hiddenNow(storage: SafeStorage): TranscriptFilter {
  cache ??= new Set(
    readVersioned(STORAGE_KEYS.transcriptFilter, { version: VERSION, validate: isShows, fallback: [], storage }),
  );
  return cache;
}

/** Shows (`shown`) or hides one kind in every transcript on this device. */
export function setShown(kind: TranscriptShow, shown: boolean, storage: SafeStorage = safeLocalStorage): void {
  const next = new Set(hiddenNow(storage));
  if (shown) next.delete(kind);
  else next.add(kind);
  cache = next;
  writeVersioned(
    STORAGE_KEYS.transcriptFilter,
    VERSION,
    TRANSCRIPT_SHOWS.filter((one) => next.has(one)),
    storage,
  );
  for (const listener of listeners) listener();
}

/** Shows everything again. */
export function showEverything(storage: SafeStorage = safeLocalStorage): void {
  for (const kind of TRANSCRIPT_SHOWS) if (hiddenNow(storage).has(kind)) setShown(kind, true, storage);
}

/** Tests: forget what was read, so the next read is the storage's. */
export function resetTranscriptFilter(): void {
  cache = null;
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** What transcripts hide on this device, and how to change it. */
export function useTranscriptFilter(): {
  readonly hidden: TranscriptFilter;
  readonly setShown: (kind: TranscriptShow, shown: boolean) => void;
  readonly showEverything: () => void;
} {
  const hidden = useSyncExternalStore(
    subscribe,
    () => hiddenNow(safeLocalStorage),
    () => SHOW_EVERYTHING,
  );
  const set = useCallback((kind: TranscriptShow, shown: boolean) => {
    setShown(kind, shown);
  }, []);
  const reset = useCallback(() => {
    showEverything();
  }, []);
  return { hidden, setShown: set, showEverything: reset };
}
