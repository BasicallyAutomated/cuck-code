/**
 * Each chat's unsent words, ONE store for every composer (2026-12-01). The Code
 * tab's composers (a project's agent column, a projectless chat, the phone) key it by session
 * (src/features/code/state/drafts.ts › `sessionDraftKey`); the Chat tab's, through its UI store's read-through slice,
 * by conversation under `chat:` (src/features/chat/state/ui-store.ts). Switching chats shows that chat's draft,
 * sending clears it, and another chat's never shows.
 *
 * Kept device-locally under `STORAGE_KEYS.agentDrafts` (versioned envelope), written shortly after typing stops and
 * when the page hides, bounded: the newest `MAX_DRAFTS`, none older than `MAX_AGE_MS`. Drafts are the person's
 * words: never logged.
 */
import { useCallback, useSyncExternalStore } from 'react';
import { STORAGE_KEYS } from '../../../../config/storage-keys.ts';
import { readVersioned, safeLocalStorage, writeVersioned, type SafeStorage } from '../../../lib/storage.ts';

const VERSION = 1;
export const MAX_DRAFTS = 200;
export const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const PERSIST_DELAY_MS = 300;

interface Draft {
  readonly text: string;
  /** When it was last typed (ms since the epoch): the oldest go first. */
  readonly at: number;
}

type Drafts = Readonly<Record<string, Draft>>;

const isDrafts = (value: unknown): value is Drafts =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every(
    (entry: unknown) =>
      typeof entry === 'object' &&
      entry !== null &&
      'text' in entry &&
      'at' in entry &&
      typeof entry.text === 'string' &&
      typeof entry.at === 'number',
  );

/** The newest `MAX_DRAFTS` drafts typed within `MAX_AGE_MS` of `now`. */
function bounded(drafts: Drafts, now: number): Drafts {
  const kept = Object.entries(drafts)
    .filter(([, draft]) => draft.text !== '' && now - draft.at <= MAX_AGE_MS)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, MAX_DRAFTS);
  return Object.fromEntries(kept);
}

const listeners = new Set<() => void>();
let cache: Drafts | null = null;
let storage: SafeStorage = safeLocalStorage;
let timer: ReturnType<typeof setTimeout> | undefined;
let listening = false;

function current(): Drafts {
  cache ??= bounded(
    readVersioned(STORAGE_KEYS.agentDrafts, { version: VERSION, validate: isDrafts, fallback: {}, storage }),
    Date.now(),
  );
  return cache;
}

/** Writes the drafts now (page hide, tests). */
export function flushDrafts(): void {
  clearTimeout(timer);
  timer = undefined;
  if (cache !== null) writeVersioned(STORAGE_KEYS.agentDrafts, VERSION, bounded(cache, Date.now()), storage);
}

function listen(): void {
  if (listening) return;
  listening = true;
  if (typeof document !== 'undefined')
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && timer !== undefined) flushDrafts();
    });
  if (typeof window !== 'undefined')
    window.addEventListener('pagehide', () => {
      if (timer !== undefined) flushDrafts();
    });
}

/** The unsent text of `key`'s composer ('' when none). */
export const draftOf = (key: string): string => current()[key]?.text ?? '';

/** Sets `key`'s draft ('' forgets it), then writes it to the device shortly after. */
export function setDraft(key: string, text: string): void {
  const drafts = current();
  if ((drafts[key]?.text ?? '') === text) return;
  const next: Record<string, Draft> = { ...drafts };
  if (text === '') Reflect.deleteProperty(next, key);
  else next[key] = { text, at: Date.now() };
  cache = next;
  listen();
  clearTimeout(timer);
  timer = setTimeout(flushDrafts, PERSIST_DELAY_MS);
  for (const listener of listeners) listener();
}

/** Tests: forget what was read (the next read is the storage's), and optionally read another storage. */
export function resetDrafts(from: SafeStorage = safeLocalStorage): void {
  clearTimeout(timer);
  timer = undefined;
  cache = null;
  storage = from;
}

/**
 * Takes in drafts kept elsewhere before (a store this one replaced): each only where `key` has no draft of its own, so
 * nothing typed here since is overwritten.
 */
export function adoptDrafts(entries: Iterable<readonly [key: string, text: string]>): void {
  for (const [key, text] of entries) if (draftOf(key) === '') setDraft(key, text);
}

/** The drafts whose key starts with `prefix`, by the rest of their key (a store's own slice of this one). */
export function draftsUnder(prefix: string): Readonly<Record<string, string>> {
  const slice: Record<string, string> = {};
  for (const [key, draft] of Object.entries(current()))
    if (key.startsWith(prefix)) slice[key.slice(prefix.length)] = draft.text;
  return slice;
}

/** Calls `listener` after any draft changes; returns the unsubscribe. */
export const subscribeDrafts = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** `key`'s draft, and how to change it: the composer re-renders on its own draft only. */
export function useDraft(key: string): readonly [string, (text: string) => void] {
  const text = useSyncExternalStore(subscribeDrafts, () => draftOf(key));
  const set = useCallback(
    (next: string) => {
      setDraft(key, next);
    },
    [key],
  );
  return [text, set] as const;
}
