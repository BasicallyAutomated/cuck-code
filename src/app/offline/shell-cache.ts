/**
 * The app's service worker, app side (src/platform/service-worker; recipes docs/recipes/enable-the-offline-shell.md
 * and docs/recipes/push-and-deep-links.md): after the first paint, a web production build registers the worker with
 * the parts this page load wants (./parts.ts: the offline shell, web push, the share target) and unregisters it when
 * it wants none. Never in Tauri (its files are on disk) nor on the dev server (there is no sw.js). A waiting new
 * version raises the update toast (`ShellUpdatePrompt`, mounted by the shell).
 */
import type { Platform } from '../../platform/index.ts';
import { wantedParts } from './parts.ts';

export { SHELL_CACHE_PARAM, shellCacheWanted } from './parts.ts';

type Apply = () => void;

let pending: Apply | null = null;
const listeners = new Set<(apply: Apply) => void>();

/** The update waiting to be applied, if any (the prompt shows it once it mounts). */
export function pendingShellUpdate(): Apply | null {
  return pending;
}

/** Calls `listener` for every new waiting version; returns the unsubscribe function. */
export function onShellUpdate(listener: (apply: Apply) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Records a waiting version and tells the prompt (exported for tests). */
export function announceShellUpdate(apply: Apply): void {
  pending = apply;
  for (const listener of listeners) listener(apply);
}

/**
 * Registers or unregisters the worker; nothing in Tauri, on the dev server, without service workers, or in the hub
 * build: there the page is a frame on AutoHUB's origin, so even the unregister step would take the hub's own `/sw.js`
 * and caches (config/hub.ts).
 */
export async function startShellCache(platform: Pick<Platform, 'kind' | 'log'>): Promise<void> {
  if (__HUB_BUILD__ === true || __TAURI_BUILD__ || platform.kind !== 'web' || !import.meta.env.PROD) return;
  const { registerServiceWorker, unregisterServiceWorker } = await import('../../platform/service-worker/register.ts');
  const parts = wantedParts();
  try {
    if (parts.length > 0) await registerServiceWorker(parts, { onUpdateReady: announceShellUpdate });
    else await unregisterServiceWorker();
  } catch {
    // A refused registration (a private window, a browser setting) leaves the app online-only, as without it.
    platform.log('warn', 'shell-cache.failed');
  }
}
