/** Platform resolution, Tauri runtime detection and the storage adapter. */
import { describe, expect, it } from 'vitest';
import { asSafeStorage, getPlatform } from '../../../src/platform/index.ts';
import { isTauriRuntime } from '../../../src/platform/tauri/detect.ts';
import { createMemoryStorage } from '../shell/harness.tsx';

describe('isTauriRuntime', () => {
  it('detects the global Tauri injects before page scripts', () => {
    expect(isTauriRuntime({})).toBe(false);
    expect(isTauriRuntime({ __TAURI_INTERNALS__: {} })).toBe(true);
    expect(isTauriRuntime()).toBe(false);
  });
});

describe('getPlatform', () => {
  it('resolves the web adapter outside Tauri, once per document', async () => {
    const first = await getPlatform();
    expect(first.kind).toBe('web');
    expect(await getPlatform()).toBe(first);
  });

  it('registers the modKey dev API (dev surfaces) for e2e shortcut helpers', async () => {
    const platform = await getPlatform();
    expect(window.__app?.modKey?.()).toBe(platform.modKey);
  });
});

describe('asSafeStorage', () => {
  it('adapts platform storage to the versioned-storage shape', () => {
    const storage = createMemoryStorage();
    const safe = asSafeStorage(storage);
    expect(safe.set('k', 'v')).toBe(true);
    expect(safe.get('k')).toBe('v');
    safe.remove('k');
    expect(storage.entries.size).toBe(0);
  });
});
