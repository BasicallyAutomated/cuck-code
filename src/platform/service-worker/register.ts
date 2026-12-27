/**
 * The page side of the app's one service worker (./parts.ts; web only — src/app/offline decides which parts):
 *
 *  - some parts wanted: registers `/sw.js?parts=…` for the whole origin (`updateViaCache: 'none'`: the browser checks
 *    the script itself on every navigation and when the tab returns to view). A NEW version that has installed while
 *    a page was already controlled waits; `onUpdateReady` gets an `apply` that hands it control and reloads into it
 *    once it has taken over (the toast's "Reload"). A first install needs no prompt. Asking for other parts is a new
 *    script URL, which the browser installs like any update.
 *  - no part wanted: unregisters the app's `/sw.js` and deletes the shell caches, so a build with every part off
 *    leaves nothing of an earlier one that had them on. (A worker still controlling the page may cache what this page
 *    loads until it unloads; the next load, no longer controlled, deletes that too.)
 *
 * Registration happens from the app's own module code (no inline script; the CSP's `worker-src 'self'` covers it).
 */
import { SERVICE_WORKER_PATH, serviceWorkerUrl, type SwPart } from './parts.ts';
import { SHELL_CACHE_PREFIX, SKIP_WAITING } from './shell-cache.ts';
import { SHARE_CACHE } from './share-target.ts';

/** The worker's path (its query names the parts). */
export const SHELL_WORKER_URL = SERVICE_WORKER_PATH;

/** The browser APIs used here (injectable: tests pass fakes). */
export interface ShellCacheEnvironment {
  readonly serviceWorker: ServiceWorkerContainer | undefined;
  readonly caches: Pick<CacheStorage, 'keys' | 'delete'> | undefined;
  readonly reload: () => void;
  /** Calls `listener` when the document becomes visible again. */
  readonly onVisible: (listener: () => void) => void;
}

function browserEnvironment(): ShellCacheEnvironment {
  return {
    serviceWorker: 'serviceWorker' in navigator ? navigator.serviceWorker : undefined,
    caches: typeof caches === 'undefined' ? undefined : caches,
    reload: () => {
      window.location.reload();
    },
    onVisible: (listener) => {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') listener();
      });
    },
  };
}

export interface ShellCacheHooks {
  /** A new version is installed and waiting: `apply` switches to it and reloads the page. */
  readonly onUpdateReady: (apply: () => void) => void;
}

/** Registers the worker with `parts` and watches for updates. Resolves once registered (or at once without support). */
export async function registerServiceWorker(
  parts: readonly SwPart[],
  { onUpdateReady }: ShellCacheHooks,
  env: ShellCacheEnvironment = browserEnvironment(),
): Promise<void> {
  const container = env.serviceWorker;
  if (container === undefined) return;
  const registration = await container.register(serviceWorkerUrl(parts), { scope: '/', updateViaCache: 'none' });
  let reloadWanted = false;
  container.addEventListener('controllerchange', () => {
    if (reloadWanted) env.reload();
  });
  const offer = (waiting: ServiceWorker): void => {
    onUpdateReady(() => {
      reloadWanted = true;
      waiting.postMessage(SKIP_WAITING);
    });
  };
  // Installed while an earlier visit was open, and still waiting.
  if (registration.waiting !== null && container.controller !== null) offer(registration.waiting);
  registration.addEventListener('updatefound', () => {
    const installing = registration.installing;
    if (installing === null) return;
    installing.addEventListener('statechange', () => {
      // A controlled page and a newly installed worker: an update (the first install has no controller).
      if (installing.state === 'installed' && container.controller !== null) offer(installing);
    });
  });
  env.onVisible(() => {
    registration.update().catch(() => undefined);
  });
}

/** Unregisters the app's worker (only its own `/sw.js`) and deletes its caches (the shell's and the shares'). */
export async function unregisterServiceWorker(env: ShellCacheEnvironment = browserEnvironment()): Promise<void> {
  const container = env.serviceWorker;
  if (container !== undefined) {
    const registrations = await container.getRegistrations();
    await Promise.all(
      registrations
        .filter((registration) => {
          const script = (registration.active ?? registration.waiting ?? registration.installing)?.scriptURL;
          return script !== undefined && new URL(script).pathname === SERVICE_WORKER_PATH;
        })
        .map((registration) => registration.unregister()),
    );
  }
  const storage = env.caches;
  if (storage !== undefined) {
    const names = await storage.keys();
    await Promise.all(
      names
        .filter((name) => name.startsWith(SHELL_CACHE_PREFIX) || name === SHARE_CACHE)
        .map((name) => storage.delete(name)),
    );
  }
}
