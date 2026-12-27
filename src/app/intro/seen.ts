/**
 * Whether the intro was seen: on this device (`first-launch`, localStorage) or in this launch (`every-launch`,
 * sessionStorage: a desktop start or a browser tab's session, so a reload does not replay it). Versioned JSON.
 */
import { SESSION_STORAGE_KEYS, STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { readVersioned, safeLocalStorage, safeSessionStorage, writeVersioned } from '../../lib/storage.ts';
import type { IntroMode } from './policy.ts';

const VERSION = 1;

const isTrue = (value: unknown): value is true => value === true;

const where = (mode: Exclude<IntroMode, 'off'>) =>
  mode === 'first-launch'
    ? { key: STORAGE_KEYS.intro, storage: safeLocalStorage }
    : { key: SESSION_STORAGE_KEYS.intro, storage: safeSessionStorage };

export function introSeen(mode: IntroMode): boolean {
  if (mode === 'off') return true;
  const { key, storage } = where(mode);
  return readVersioned(key, { version: VERSION, fallback: false, validate: isTrue, storage });
}

export function markIntroSeen(mode: IntroMode): void {
  if (mode === 'off') return;
  const { key, storage } = where(mode);
  writeVersioned(key, VERSION, true, storage);
}
