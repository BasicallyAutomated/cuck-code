/**
 * The offline shell (capability `offline.shellCache`): the worker's rules (src/platform/service-worker/shell-cache.ts)
 * against a fake CacheStorage, and the page side (register.ts) against a fake service worker container — the
 * update flow (a waiting version → `onUpdateReady` → apply → skip waiting → reload once it took over) and the clean
 * removal when the switch is off.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  registerServiceWorker,
  SHELL_WORKER_URL,
  unregisterServiceWorker,
} from '../../../src/platform/service-worker/register.ts';
import {
  dropOldCaches,
  precache,
  respondToAsset,
  respondToNavigation,
  routeRequest,
  shellCacheName,
  SKIP_WAITING,
  type ShellCacheManifest,
  type ShellScope,
} from '../../../src/platform/service-worker/shell-cache.ts';

const ORIGIN = 'https://app.example';
const MANIFEST: ShellCacheManifest = { version: 'v2', precache: ['/index.html', '/assets/index-abc.js'] };

/** A CacheStorage of Maps (URL → body text); `match` ignores everything but the URL, like ignoreVary on one URL. */
function fakeCaches(initial: Record<string, Record<string, string>> = {}) {
  const stores = new Map(Object.entries(initial).map(([name, entries]) => [name, new Map(Object.entries(entries))]));
  const urlOf = (request: Request | string): string =>
    new URL(typeof request === 'string' ? request : request.url, ORIGIN).pathname;
  const cacheFor = (store: Map<string, string>) =>
    ({
      addAll: (requests: readonly (Request | string)[]) => {
        for (const request of requests) store.set(urlOf(request), `net:${urlOf(request)}`);
        return Promise.resolve();
      },
      match: (request: Request | string) => {
        const body = store.get(urlOf(request));
        return Promise.resolve(body === undefined ? undefined : new Response(body));
      },
      put: async (request: Request | string, response: Response) => {
        store.set(urlOf(request), await response.text());
      },
    }) as unknown as Cache;
  const caches: ShellScope['caches'] = {
    open: (name) => {
      const store = stores.get(name) ?? new Map<string, string>();
      stores.set(name, store);
      return Promise.resolve(cacheFor(store));
    },
    has: (name) => Promise.resolve(stores.has(name)),
    keys: () => Promise.resolve([...stores.keys()]),
    delete: (name) => Promise.resolve(stores.delete(name)),
  };
  return { caches, stores };
}

function scope(fetch: ShellScope['fetch'], initial?: Record<string, Record<string, string>>) {
  const fake = fakeCaches(initial);
  return { scope: { origin: ORIGIN, caches: fake.caches, fetch } satisfies ShellScope, stores: fake.stores };
}

const offline = () => Promise.reject(new TypeError('Failed to fetch'));
const online = (body: string) => () => Promise.resolve(new Response(body, { status: 200 }));
const get = (path: string, mode: RequestMode = 'cors') => ({ method: 'GET', mode, url: `${ORIGIN}${path}` });

describe('routeRequest', () => {
  it('navigations network-first, hashed assets cache-first, everything else untouched', () => {
    expect(routeRequest(get('/chat/abc', 'navigate'), ORIGIN)).toBe('navigate');
    expect(routeRequest(get('/assets/route-abc.js'), ORIGIN)).toBe('asset');
    // Never an API call, another origin, a write, or a fixed-name file.
    expect(routeRequest(get('/v1/conversations'), ORIGIN)).toBe('pass');
    expect(routeRequest({ ...get('/assets/x.js'), method: 'POST' }, ORIGIN)).toBe('pass');
    expect(routeRequest({ method: 'GET', mode: 'cors', url: 'https://api.example/assets/x.js' }, ORIGIN)).toBe('pass');
    expect(routeRequest(get('/manifest.webmanifest'), ORIGIN)).toBe('pass');
    expect(routeRequest(get('/sw.js'), ORIGIN)).toBe('pass');
  });
});

describe('install and activate', () => {
  it('precaches the manifest into its version, and activation drops only older shell caches', async () => {
    const { scope: worker, stores } = scope(offline, { 'app-shell-v1': {}, 'someone-else': {} });
    await precache(worker, MANIFEST);
    expect([...(stores.get(shellCacheName('v2'))?.keys() ?? [])]).toEqual(['/index.html', '/assets/index-abc.js']);
    await dropOldCaches(worker, MANIFEST);
    expect([...stores.keys()].sort()).toEqual(['app-shell-v2', 'someone-else']);
  });
});

describe('fetch', () => {
  it('navigation: the network while online; offline, this version’s index.html', async () => {
    const cached = { 'app-shell-v2': { '/index.html': 'cached index' } };
    await expect(
      (await respondToNavigation(scope(online('fresh'), cached).scope, MANIFEST, new Request(`${ORIGIN}/chat`))).text(),
    ).resolves.toBe('fresh');
    await expect(
      (await respondToNavigation(scope(offline, cached).scope, MANIFEST, new Request(`${ORIGIN}/chat`))).text(),
    ).resolves.toBe('cached index');
    await expect(respondToNavigation(scope(offline).scope, MANIFEST, new Request(`${ORIGIN}/chat`))).rejects.toThrow(
      'Failed to fetch',
    );
  });

  it('asset: the cache first; a miss is fetched and kept', async () => {
    const fetch = vi.fn(online('from network'));
    const { scope: worker, stores } = scope(fetch, { 'app-shell-v2': { '/assets/a.js': 'from cache' } });
    await expect((await respondToAsset(worker, MANIFEST, new Request(`${ORIGIN}/assets/a.js`))).text()).resolves.toBe(
      'from cache',
    );
    expect(fetch).not.toHaveBeenCalled();
    await expect((await respondToAsset(worker, MANIFEST, new Request(`${ORIGIN}/assets/b.js`))).text()).resolves.toBe(
      'from network',
    );
    expect(stores.get('app-shell-v2')?.get('/assets/b.js')).toBe('from network');
  });

  it('asset: once the page deleted the caches, nothing is cached again (no cache is recreated)', async () => {
    const { scope: worker, stores } = scope(online('from network'));
    await respondToAsset(worker, MANIFEST, new Request(`${ORIGIN}/assets/b.js`));
    expect(stores.size).toBe(0);
  });
});

/** A fake ServiceWorkerContainer + registration with event plumbing. */
function fakeContainer(options: { controller?: boolean; waiting?: boolean } = {}) {
  const events = new EventTarget();
  const registrationEvents = new EventTarget();
  const worker = (state: string) =>
    Object.assign(new EventTarget(), { state, postMessage: vi.fn(), scriptURL: `${ORIGIN}${SHELL_WORKER_URL}` });
  const waiting = options.waiting === true ? worker('installed') : null;
  const registration = {
    waiting,
    installing: null as ReturnType<typeof worker> | null,
    active: worker('activated'),
    update: vi.fn(() => Promise.resolve()),
    addEventListener: registrationEvents.addEventListener.bind(registrationEvents),
  };
  const container = {
    controller: options.controller === true ? {} : null,
    register: vi.fn(() => Promise.resolve(registration)),
    addEventListener: events.addEventListener.bind(events),
  };
  const env = {
    serviceWorker: container as unknown as ServiceWorkerContainer,
    caches: undefined,
    reload: vi.fn(),
    visible: [] as (() => void)[],
    onVisible(listener: () => void) {
      env.visible.push(listener);
    },
  };
  return {
    env,
    container,
    registration,
    /** A new version starts installing and reaches `installed`. */
    install() {
      const installing = worker('installing');
      registration.installing = installing;
      registrationEvents.dispatchEvent(new Event('updatefound'));
      installing.state = 'installed';
      installing.dispatchEvent(new Event('statechange'));
      return installing;
    },
    takeOver() {
      events.dispatchEvent(new Event('controllerchange'));
    },
  };
}

describe('registerServiceWorker', () => {
  it('registers /sw.js with its parts for the whole origin, revalidating the script itself', async () => {
    const fake = fakeContainer();
    await registerServiceWorker(['shellCache', 'shareTarget'], { onUpdateReady: vi.fn() }, fake.env);
    expect(fake.container.register).toHaveBeenCalledWith('/sw.js?parts=shellCache,shareTarget', {
      scope: '/',
      updateViaCache: 'none',
    });
  });

  it('the first install needs no prompt; an update does: apply skips waiting, then reloads once it took over', async () => {
    const first = fakeContainer({ controller: false });
    const onFirst = vi.fn();
    await registerServiceWorker(['shellCache'], { onUpdateReady: onFirst }, first.env);
    first.install();
    expect(onFirst).not.toHaveBeenCalled();

    const update = fakeContainer({ controller: true });
    const onUpdateReady = vi.fn<(apply: () => void) => void>();
    await registerServiceWorker(['shellCache'], { onUpdateReady }, update.env);
    const installed = update.install();
    expect(onUpdateReady).toHaveBeenCalledOnce();
    update.takeOver();
    expect(update.env.reload).not.toHaveBeenCalled();
    onUpdateReady.mock.calls[0]?.[0]();
    expect(installed.postMessage).toHaveBeenCalledWith(SKIP_WAITING);
    update.takeOver();
    expect(update.env.reload).toHaveBeenCalledOnce();
  });

  it('a version that installed during an earlier visit and still waits is offered at once', async () => {
    const fake = fakeContainer({ controller: true, waiting: true });
    const onUpdateReady = vi.fn();
    await registerServiceWorker(['shellCache'], { onUpdateReady }, fake.env);
    expect(onUpdateReady).toHaveBeenCalledOnce();
  });

  it('checks for a new version when the tab becomes visible again', async () => {
    const fake = fakeContainer();
    await registerServiceWorker(['shellCache'], { onUpdateReady: vi.fn() }, fake.env);
    for (const listener of fake.env.visible) listener();
    expect(fake.registration.update).toHaveBeenCalledOnce();
  });

  it('does nothing where service workers are unavailable', async () => {
    await expect(
      registerServiceWorker(
        ['shellCache'],
        { onUpdateReady: vi.fn() },
        { serviceWorker: undefined, caches: undefined, reload: vi.fn(), onVisible: vi.fn() },
      ),
    ).resolves.toBeUndefined();
  });
});

describe('unregisterServiceWorker', () => {
  it('removes only the app’s own worker (whatever its parts) and only its caches', async () => {
    const ours = {
      active: { scriptURL: `${ORIGIN}/sw.js?parts=shellCache,push` },
      unregister: vi.fn(() => Promise.resolve(true)),
    };
    const other = { active: { scriptURL: `${ORIGIN}/other-sw.js` }, unregister: vi.fn(() => Promise.resolve(true)) };
    const { caches, stores } = fakeCaches({
      'app-shell-v1': {},
      'app-shell-v2': {},
      'app-share': {},
      'someone-else': {},
    });
    await unregisterServiceWorker({
      serviceWorker: { getRegistrations: () => Promise.resolve([ours, other]) } as unknown as ServiceWorkerContainer,
      caches,
      reload: vi.fn(),
      onVisible: vi.fn(),
    });
    expect(ours.unregister).toHaveBeenCalledOnce();
    expect(other.unregister).not.toHaveBeenCalled();
    expect([...stores.keys()]).toEqual(['someone-else']);
  });
});
