/**
 * What's new, read and unread (capability `help.whatsNew`), on this device (`app.v1.whats-new-seen`, versioned JSON):
 *  - `seen`: the newest release this device has read. A release is unread when it is newer than that and not newer
 *    than the running app (a remote changelog may already list the next release).
 *  - `autoOpened`: the app version What's new last opened for by itself (config/help.ts › WHATS_NEW.autoOpen), so it
 *    opens once per update, never twice.
 * The first start ever stores the running version as read: a new install has nothing to catch up on.
 *
 * In a build with people the record is each person's, in their account (./whats-new-account.ts, accounts phase 6):
 * this device's record is then only what it held before (taken up by an account with nothing yet), and the device
 * keeps a copy of each person's (`app.v1.whats-new-people`, the newest 20) for when the account can't be read.
 *
 * A tiny external store, so the "?" button's dot, the help center, the settings row and the dialog agree at once.
 */
import { useSyncExternalStore } from 'react';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { compareVersions } from '../../lib/help-content.ts';
import { readVersioned, writeVersioned } from '../../lib/storage.ts';

export interface WhatsNewState {
  readonly seen: string | null;
  readonly autoOpened: string | null;
}

const VERSION = 1;
const EMPTY: WhatsNewState = { seen: null, autoOpened: null };

const isState = (value: unknown): value is WhatsNewState =>
  typeof value === 'object' &&
  value !== null &&
  ['seen', 'autoOpened'].every((key) => {
    const field = (value as Record<string, unknown>)[key];
    return field === null || typeof field === 'string';
  });

/** A person's copy on this device. */
interface PersonCopy extends WhatsNewState {
  readonly personId: string;
}

/** Enough for the people who share a device; the oldest goes first. */
const MAX_PEOPLE = 20;

const isCopies = (value: unknown): value is PersonCopy[] =>
  Array.isArray(value) &&
  value.every((copy: unknown) => isState(copy) && typeof (copy as { personId?: unknown }).personId === 'string');

let cached: WhatsNewState | null = null;
let cachedCopies: readonly PersonCopy[] | null = null;
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of [...listeners]) listener();
};

function read(): WhatsNewState {
  cached ??= readVersioned(STORAGE_KEYS.whatsNewSeen, { version: VERSION, fallback: EMPTY, validate: isState });
  return cached;
}

function write(next: WhatsNewState): void {
  cached = next;
  writeVersioned(STORAGE_KEYS.whatsNewSeen, VERSION, next);
  notify();
}

function readCopies(): readonly PersonCopy[] {
  cachedCopies ??= readVersioned(STORAGE_KEYS.whatsNewPeople, { version: VERSION, fallback: [], validate: isCopies });
  return cachedCopies;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useWhatsNewState(): WhatsNewState {
  return useSyncExternalStore(subscribe, read, read);
}

/** This device's copy of the person's record (null: none). */
export function useWhatsNewCopy(personId: string | null): WhatsNewState | null {
  const copies = useSyncExternalStore(subscribe, readCopies, readCopies);
  const copy = personId === null ? undefined : copies.find((each) => each.personId === personId);
  return copy ?? null;
}

/** Keeps `state` as this device's copy of the person's record (now the newest). */
export function writeWhatsNewCopy(personId: string, state: WhatsNewState): void {
  const others = readCopies().filter((copy) => copy.personId !== personId);
  cachedCopies = [...others, { personId, seen: state.seen, autoOpened: state.autoOpened }].slice(-MAX_PEOPLE);
  writeVersioned(STORAGE_KEYS.whatsNewPeople, VERSION, cachedCopies);
  notify();
}

/** The first start ever: everything up to the running version counts as read. */
export function initializeWhatsNew(appVersion: string): void {
  if (read().seen === null) write({ ...read(), seen: appVersion });
}

/** Marks every release up to `version` as read (never moves backwards). */
export function markReadUpTo(version: string): void {
  const state = read();
  if (state.seen !== null && compareVersions(state.seen, version) >= 0) return;
  write({ ...state, seen: version });
}

export function markAutoOpened(appVersion: string): void {
  write({ ...read(), autoOpened: appVersion });
}

/** The unread versions among `versions`, for the app at `appVersion`. */
export function unreadVersions(versions: readonly string[], state: WhatsNewState, appVersion: string): string[] {
  const { seen } = state;
  if (seen === null) return [];
  return versions.filter((version) => compareVersions(version, seen) > 0 && compareVersions(version, appVersion) <= 0);
}

/** Whether What's new should open by itself now: an update with unread notes it has not opened for yet. */
export function shouldAutoOpen(unread: readonly string[], state: WhatsNewState, appVersion: string): boolean {
  return unread.length > 0 && state.autoOpened !== appVersion;
}

/** Tests: forget the cached state (the next read goes to storage). */
export function resetWhatsNewCache(): void {
  cached = null;
  cachedCopies = null;
}
