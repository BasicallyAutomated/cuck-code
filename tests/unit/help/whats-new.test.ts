/** What's new, read and unread (src/app/help/whats-new-state.ts). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import {
  initializeWhatsNew,
  markAutoOpened,
  markReadUpTo,
  resetWhatsNewCache,
  shouldAutoOpen,
  unreadVersions,
} from '../../../src/app/help/whats-new-state.ts';
import { readVersioned } from '../../../src/lib/storage.ts';

const VERSIONS = ['1.3.0', '1.2.0', '1.1.0'];
const stored = () =>
  readVersioned(STORAGE_KEYS.whatsNewSeen, {
    version: 1,
    fallback: null,
    validate: (value): value is { seen: string | null; autoOpened: string | null } => typeof value === 'object',
  });

beforeEach(() => {
  localStorage.clear();
  resetWhatsNewCache();
});
afterEach(() => {
  localStorage.clear();
  resetWhatsNewCache();
});

describe("What's new state", () => {
  it('counts nothing as unread on a first start, and remembers the running version as read', () => {
    initializeWhatsNew('1.2.0');
    expect(stored()).toEqual({ seen: '1.2.0', autoOpened: null });
    expect(unreadVersions(VERSIONS, { seen: null, autoOpened: null }, '1.2.0')).toEqual([]);
  });

  it('marks releases newer than the last read and not newer than the app as unread', () => {
    const state = { seen: '1.1.0', autoOpened: null };
    expect(unreadVersions(VERSIONS, state, '1.2.0')).toEqual(['1.2.0']);
    expect(unreadVersions(VERSIONS, state, '1.3.0')).toEqual(['1.3.0', '1.2.0']);
  });

  it('opens by itself once per update', () => {
    const state = { seen: '1.1.0', autoOpened: null };
    expect(shouldAutoOpen(['1.2.0'], state, '1.2.0')).toBe(true);
    expect(shouldAutoOpen(['1.2.0'], { ...state, autoOpened: '1.2.0' }, '1.2.0')).toBe(false);
    expect(shouldAutoOpen([], state, '1.2.0')).toBe(false);
    markAutoOpened('1.2.0');
    expect(stored()).toMatchObject({ autoOpened: '1.2.0' });
  });

  it('marks read up to a version, never backwards', () => {
    initializeWhatsNew('1.1.0');
    markReadUpTo('1.3.0');
    expect(stored()).toMatchObject({ seen: '1.3.0' });
    markReadUpTo('1.2.0');
    expect(stored()).toMatchObject({ seen: '1.3.0' });
  });
});
