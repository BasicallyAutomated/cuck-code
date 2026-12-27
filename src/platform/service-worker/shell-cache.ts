/**
 * The offline shell's rules (capability `offline.shellCache`), shared by the service worker (./service.worker.ts)
 * and the page (./register.ts). Pure: the worker passes its own globals in, so tests drive it with fakes.
 *
 *  - Install: precache the shell (`manifest.precache`: what index.html loads, the workers, the default tab; listed
 *    by the build, tools/vite-plugin-shell-cache) into the cache of this version, bypassing the HTTP cache's stale
 *    copies (`no-cache`: hashed files answer 304).
 *  - Activate: delete the caches of older versions.
 *  - Navigations (any app URL): the network first; offline, the precached index.html of THIS version (the page
 *    whose hashed files this cache holds — never a newer document that names files it does not have).
 *  - Hashed `/assets/*`: the cache first; a miss is fetched and kept (a lazy chunk opened online works offline later).
 *  - Everything else — API calls, other origins, anything but GET, the manifest, `sw.js` itself: untouched, the
 *    browser's normal path. Nothing an API answers is ever cached.
 */

/** What the build injects into sw.js. */
export interface ShellCacheManifest {
  /** Changes whenever a precached file does (their names carry content hashes). */
  readonly version: string;
  /** Same-origin URLs: '/index.html' first, then the hashed shell files. */
  readonly precache: readonly string[];
}

export const SHELL_CACHE_PREFIX = 'app-shell-';
export const SHELL_INDEX = '/index.html';
export const HASHED_PREFIX = '/assets/';
/** The page asks a waiting worker to take over (the "Reload" of the update toast). */
export const SKIP_WAITING = 'shell-cache:skip-waiting';

export const shellCacheName = (version: string): string => `${SHELL_CACHE_PREFIX}${version}`;

export type RequestRoute = 'navigate' | 'asset' | 'pass';

/** Which strategy a request gets (see the module note). */
export function routeRequest(
  request: { readonly method: string; readonly mode: string; readonly url: string },
  origin: string,
): RequestRoute {
  if (request.method !== 'GET') return 'pass';
  const url = new URL(request.url);
  if (url.origin !== origin) return 'pass';
  if (request.mode === 'navigate') return 'navigate';
  return url.pathname.startsWith(HASHED_PREFIX) ? 'asset' : 'pass';
}

/** The parts of the service worker global scope the rules use. */
export interface ShellScope {
  readonly origin: string;
  readonly caches: Pick<CacheStorage, 'open' | 'keys' | 'delete' | 'has'>;
  fetch(request: Request | string): Promise<Response>;
}

export async function precache(scope: ShellScope, manifest: ShellCacheManifest): Promise<void> {
  const cache = await scope.caches.open(shellCacheName(manifest.version));
  await cache.addAll(manifest.precache.map((url) => new Request(new URL(url, scope.origin), { cache: 'no-cache' })));
}

/** Deletes every shell cache but this version's. */
export async function dropOldCaches(scope: ShellScope, manifest: ShellCacheManifest): Promise<void> {
  const current = shellCacheName(manifest.version);
  const names = await scope.caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith(SHELL_CACHE_PREFIX) && name !== current)
      .map((name) => scope.caches.delete(name)),
  );
}

/**
 * Matching ignores `Vary`: a server may vary on `Origin` (CORS middleware does), and a module script asks with an
 * `Origin` the install did not send. Every cached file is hashed or this version's index.html, so one URL is one
 * response.
 */
const MATCH = { ignoreVary: true } as const;

/**
 * This version's cache, if it still exists. The page deletes the caches when the switch goes off while this worker
 * still controls it (until it unloads), and opening would create the cache again.
 */
async function currentCache(scope: ShellScope, manifest: ShellCacheManifest): Promise<Cache | undefined> {
  const name = shellCacheName(manifest.version);
  return (await scope.caches.has(name)) ? scope.caches.open(name) : undefined;
}

/** Network first; offline (the fetch rejects), this version's index.html. */
export async function respondToNavigation(
  scope: ShellScope,
  manifest: ShellCacheManifest,
  request: Request,
): Promise<Response> {
  try {
    return await scope.fetch(request);
  } catch (error) {
    const index = await (await currentCache(scope, manifest))?.match(SHELL_INDEX, MATCH);
    if (index !== undefined) return index;
    throw error;
  }
}

/** Cache first; a miss is fetched and, when it succeeded, kept in this version's cache. */
export async function respondToAsset(
  scope: ShellScope,
  manifest: ShellCacheManifest,
  request: Request,
): Promise<Response> {
  const cache = await currentCache(scope, manifest);
  const cached = await cache?.match(request, MATCH);
  if (cached !== undefined) return cached;
  const response = await scope.fetch(request);
  if (response.ok && cache !== undefined) await cache.put(request, response.clone());
  return response;
}
