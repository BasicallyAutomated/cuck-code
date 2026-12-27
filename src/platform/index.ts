/**
 * Platform resolution. The web adapter is the default; the Tauri adapter is dynamically imported only when
 * `__TAURI_BUILD__` (a build-time constant) is true AND the runtime reports Tauri, so web builds
 * dead-code-eliminate the import and never contain @tauri-apps/*. A Tauri build opened in a plain browser
 * (e.g. `tauri dev`'s URL in another tab) falls back to the web adapter. The hub build (`__HUB_BUILD__`) gets the hub
 * adapter (./hub.ts), the web one with its bridge to the AutoHUB page that frames it.
 */
import { registerDevApi } from '../dev/probes.ts';
import type { SafeStorage } from '../lib/storage.ts';
import { isTauriRuntime } from './tauri/detect.ts';
import type { Platform, PlatformStorage } from './types.ts';
import { createWebPlatform } from './web.ts';

export type * from './types.ts';

/**
 * Adapts platform storage to the SafeStorage shape src/lib/storage.ts's versioned helpers take.
 * PlatformStorage reports no write result, so writes count as accepted (readers fall back to defaults anyway).
 */
export function asSafeStorage(storage: PlatformStorage): SafeStorage {
  return {
    get: (key) => storage.get(key),
    set: (key, value) => {
      storage.set(key, value);
      return true;
    },
    remove: (key) => {
      storage.remove(key);
    },
  };
}

let resolved: Promise<Platform> | undefined;

async function resolvePlatform(): Promise<Platform> {
  // The hub build (config/hub.ts): the web platform, with the parts the hub's page must do through its bridge. Folded
  // away in every other build, so they never carry it.
  if (__HUB_BUILD__ === true) {
    const { createHubPlatform } = await import('./hub.ts');
    return createHubPlatform();
  }
  if (__TAURI_BUILD__ && isTauriRuntime()) {
    try {
      const { createTauriPlatform } = await import('./tauri/adapter.ts');
      return createTauriPlatform();
    } catch {
      // A missing chunk or IPC init failure must not take the app down: degrade to browser behaviour.
      const fallback = createWebPlatform();
      fallback.log('error', 'platform.tauri.unavailable');
      return fallback;
    }
  }
  return createWebPlatform();
}

/** The platform adapter (resolved once per document). */
export function getPlatform(): Promise<Platform> {
  resolved ??= resolvePlatform().then((platform) => {
    // e2e shortcut helpers press exactly the Mod key the app listens for (see tests/e2e/fixtures.ts).
    if (__DEV_SURFACES__) registerDevApi('modKey', () => platform.modKey);
    return platform;
  });
  return resolved;
}
