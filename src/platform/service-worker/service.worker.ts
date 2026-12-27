/**
 * The app's ONE service worker, served as `/sw.js` and composed of parts (./parts.ts): the offline shell
 * (./shell-cache.ts) and the share target (./share-target.ts). The build bundles this file into
 * one classic script (no imports left, no eval: the CSP's `worker-src 'self'` covers it) and puts `SW_BUILD` in front
 * of it (tools/vite-plugin-service-worker): the parts this build compiled in, the shell's manifest and the app's name.
 * A new deploy is a byte-different sw.js, which is how the browser finds the update.
 *
 * A part runs only when the page asked for it in the worker's URL as well (`/sw.js?parts=…`). A new version waits
 * until the page says so (the "Reload" of its toast); the very first one takes over at once.
 */
import { partsOf, type SwPart } from './parts.ts';
import {
  dropOldCaches,
  precache,
  respondToAsset,
  respondToNavigation,
  routeRequest,
  SHELL_CACHE_PREFIX,
  SKIP_WAITING,
  type ShellCacheManifest,
  type ShellScope,
} from './shell-cache.ts';
import { isShareRequest, receiveShare } from './share-target.ts';

/** What the build injects. */
interface ServiceWorkerBuild {
  readonly parts: readonly SwPart[];
  /** The shell's manifest, when the shell part is compiled in. */
  readonly shell: ShellCacheManifest | null;
  /** The brand's app name: the title of a push that came without one. */
  readonly appName: string;
}

declare const SW_BUILD: ServiceWorkerBuild;

interface WaitUntilEvent {
  waitUntil(work: Promise<unknown>): void;
}

/** The service worker global scope (the WebWorker lib types `self` as a plain worker). */
interface ServiceWorkerSelf {
  readonly location: Location;
  readonly caches: CacheStorage;
  readonly crypto: Crypto;
  readonly registration: {
    readonly active: unknown;
  };
  fetch(request: Request | string): Promise<Response>;
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', listener: (event: WaitUntilEvent) => void): void;
  addEventListener(
    type: 'fetch',
    listener: (event: { readonly request: Request; respondWith(response: Promise<Response>): void }) => void,
  ): void;
  addEventListener(type: 'message', listener: (event: { readonly data: unknown }) => void): void;
}

const worker = self as unknown as ServiceWorkerSelf;
const origin = worker.location.origin;
const parts = partsOf(worker.location.href, SW_BUILD.parts);
const shell = parts.includes('shellCache') ? SW_BUILD.shell : null;
const scope: ShellScope = { origin, caches: worker.caches, fetch: (request) => worker.fetch(request) };

/** Without the shell part, any shell cache an earlier version kept is deleted (it would never be read again). */
async function dropShellCaches(): Promise<void> {
  const names = await worker.caches.keys();
  await Promise.all(
    names.filter((name) => name.startsWith(SHELL_CACHE_PREFIX)).map((name) => worker.caches.delete(name)),
  );
}

worker.addEventListener('install', (event) => {
  const first = worker.registration.active === null;
  const ready = shell === null ? Promise.resolve() : precache(scope, shell);
  event.waitUntil(ready.then(() => (first ? worker.skipWaiting() : undefined)));
});

worker.addEventListener('activate', (event) => {
  event.waitUntil(shell === null ? dropShellCaches() : dropOldCaches(scope, shell));
});

worker.addEventListener('fetch', (event) => {
  const { request } = event;
  if (parts.includes('shareTarget') && isShareRequest(request, origin)) {
    event.respondWith(
      receiveShare({ origin, caches: worker.caches, newId: () => worker.crypto.randomUUID(), now: Date.now }, request),
    );
    return;
  }
  if (shell === null) return;
  const route = routeRequest(request, origin);
  if (route === 'navigate') event.respondWith(respondToNavigation(scope, shell, request));
  else if (route === 'asset') event.respondWith(respondToAsset(scope, shell, request));
});

worker.addEventListener('message', (event) => {
  if (event.data === SKIP_WAITING) void worker.skipWaiting();
});
