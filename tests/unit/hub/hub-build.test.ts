/**
 * The hub build (config/hub.ts, docs/architecture/hub-build.md): this app framed by AutoHUB's cuck plugin.
 *  - the app path and the router's basename under the plugin's frame door;
 *  - the hub marker: accepted only naming exactly the relay, only in the hub build (negative controls: another base,
 *    no marker, the marker in any other build);
 *  - the CSRF header the hub requires on writes: sent on the hub page only (negative control: the LAN page, an engine);
 *  - a 401 renews the hub's sign-in through the bridge and is sent once more (negative control: no renewal);
 *  - the bridge reads only the parent on this origin (negative control: another origin, another window);
 *  - the build's prefixed storage keys (theme-boot too), its switches and its CSP.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cspHeaderValue, hubCspDirectives, hubCspHeaderValue } from '../../../config/csp.ts';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { HUB, hubBuild, hubCapabilities, hubUiCompat } from '../../../config/hub.ts';
import { APP_STORAGE_PREFIX, STORAGE_KEYS, storageKeysFor } from '../../../config/storage-keys.ts';
import { HttpBackend, type EngineTarget } from '../../../src/api/worker/http-backend.ts';
import {
  ENGINE_PAGE_BASE,
  ENGINE_PAGE_TOKEN,
  HUB_PAGE_BASE,
  HUB_PAGE_TOKEN,
  localEngineBase,
  localEngineBearer,
  localEngineHeaders,
} from '../../../src/api/worker/local-engine.ts';
import { chooseLocalEngine, hostedByHub, hubEngineChanges, reaskLocalEngine } from '../../../src/app/local-engine.ts';
import { appBase, appBasename, appPath } from '../../../src/app/route-paths.ts';
import {
  createHubBridge,
  HUB_MESSAGE,
  HUB_PREVIEW_DOOR_MARGIN_MS,
  readHubCsrfToken,
  type HubBridgeEnvironment,
} from '../../../src/platform/hub.ts';
import type { PlatformHub } from '../../../src/platform/types.ts';
import { generateThemeBoot } from '../../../tools/vite-plugin-brand/theme-boot.ts';
import { brand } from '../../fixtures/brands/reference.ts';
import { withClient } from '../api/backend-client.ts';

const CSRF = 'c5'.repeat(32);
const ORIGIN = 'https://hub.example';
const BASE = HUB.frameBase;
const HTTP_ON = { apiMode: 'http', code: { enabled: true, localMode: true } } as const;

afterEach(() => {
  vi.unstubAllEnvs();
  for (const meta of document.head.querySelectorAll(`meta[name="${HUB.marker}"]`)) meta.remove();
});

describe('app path and router basename', () => {
  it('takes the frame base off a browser pathname, and leaves the root build as it was', () => {
    expect(appPath(`${BASE}chat/c-1`, BASE)).toBe('/chat/c-1');
    expect(appPath(BASE, BASE)).toBe('/');
    expect(appPath(BASE.replace(/\/$/, ''), BASE)).toBe('/');
    expect(appPath('/chat/c-1', '/')).toBe('/chat/c-1');
    // Not a segment of the base: left as it is (a sibling path never loses a prefix it does not have).
    expect(appPath('/api/plugin-frames/cuck/application/x', BASE)).toBe('/api/plugin-frames/cuck/application/x');
  });

  it('the basename is the base without its slash, and `/` for the root build', () => {
    expect(appBasename(BASE)).toBe('/api/plugin-frames/cuck/app');
    expect(appBasename('/')).toBe('/');
  });

  it('the router takes the basename and matches app paths under the frame base', async () => {
    // Vite writes the build's base into `import.meta.env.BASE_URL` at build time (checked in the built dist/hub).
    expect(appBase()).toBe('/');
    window.history.replaceState(null, '', `${BASE}code`);
    const { createAppRouter, NOT_FOUND_ROUTE_ID } = await import('../../../src/app/router.tsx');
    const ids = (router: ReturnType<typeof createAppRouter>): string[] => router.state.matches.map((m) => m.route.id);
    const router = createAppRouter(appBasename(BASE));
    expect(router.basename).toBe('/api/plugin-frames/cuck/app');
    expect(appPath(router.state.location.pathname, BASE)).toBe('/code');
    expect(ids(router)).not.toContain(NOT_FOUND_ROUTE_ID);
    router.dispose();
    // Negative control: the root basename reads the frame base as part of the path, which no route of the app's has.
    const root = createAppRouter();
    expect(root.basename).toBe('/');
    expect(ids(root)).toContain(NOT_FOUND_ROUTE_ID);
    root.dispose();
    window.history.replaceState(null, '', '/');
  });
});

function marker(content: string): void {
  const meta = document.createElement('meta');
  meta.name = HUB.marker;
  meta.content = content;
  document.head.append(meta);
}

const hubPlatform = (
  refresh: () => Promise<boolean> = () => Promise.resolve(true),
  business: string | null = null,
): PlatformHub => ({
  apiBase: HUB.apiBase,
  csrfToken: () => CSRF,
  refreshSession: refresh,
  pageLink: (path) => `${ORIGIN}/plugins/cuck?at=${encodeURIComponent(path)}`,
  postPath: () => undefined,
  onPath: () => () => undefined,
  business: () => business,
  businessReady: () => Promise.resolve(),
  onBusiness: () => () => undefined,
  previewDoor: () => Promise.resolve({ ok: false, reason: 'unavailable' }),
});

describe('the hub marker (main thread)', () => {
  it('is not this test build: the constant is false outside `vite build --mode hub`', () => {
    expect(hubBuild()).toBe(false);
    expect(__HUB_BUILD__).toBe(false);
  });

  it('connects to exactly the relay, with the CSRF header and no bearer', async () => {
    marker(HUB.apiBase);
    expect(hostedByHub()).toBe('/api/plugins/cuck/ui');
    const log = vi.fn();
    const choice = await chooseLocalEngine({ hub: hubPlatform(), log }, { ...HTTP_ON, hub: true });
    expect(choice).toEqual({
      state: 'connected',
      endpoint: { baseUrl: '/api/plugins/cuck/ui', token: HUB_PAGE_TOKEN, extraHeaders: { 'x-csrf-token': CSRF } },
    });
    expect(log).not.toHaveBeenCalled();
  });

  it('negative control: a marker naming another base, or none, is refused', async () => {
    for (const content of ['/api/plugins/cuck/ui/', '/api/plugins/other/ui', 'https://evil.example/api', '/']) {
      const log = vi.fn();
      const choice = await chooseLocalEngine(
        { hub: hubPlatform(), log },
        { ...HTTP_ON, hub: true, hostedByHub: content },
      );
      expect(choice, content).toEqual({ state: 'unavailable' });
      expect(log).toHaveBeenCalledWith('warn', 'hub.page.refused', { marker: 'other-base' });
    }
    const log = vi.fn();
    expect(await chooseLocalEngine({ hub: hubPlatform(), log }, { ...HTTP_ON, hub: true, hostedByHub: null })).toEqual({
      state: 'unavailable',
    });
    expect(log).toHaveBeenCalledWith('warn', 'hub.page.refused', { marker: 'absent' });
  });

  it('negative control: outside the hub build the hub marker means nothing', async () => {
    marker(HUB.apiBase);
    expect(await chooseLocalEngine({ hub: hubPlatform(), log: vi.fn() }, { ...HTTP_ON, hub: false })).toEqual({
      state: 'off',
    });
  });

  it('a 401 asks the hub to renew its sign-in, then hands the same relay back marked renewed', async () => {
    const refresh = vi.fn(() => Promise.resolve(true));
    expect(await reaskLocalEngine({ hub: hubPlatform(refresh), log: vi.fn() }, 'unauthorized')).toEqual({
      baseUrl: HUB.apiBase,
      token: HUB_PAGE_TOKEN,
      extraHeaders: { 'x-csrf-token': CSRF },
      renewed: true,
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(
      await reaskLocalEngine({ hub: hubPlatform(() => Promise.resolve(false)), log: vi.fn() }, 'unauthorized'),
    ).toBeNull();
  });

  it('negative control: an unreachable engine never asks the hub; a stale CSRF token is only read again', async () => {
    const refresh = vi.fn(() => Promise.resolve(true));
    expect(await reaskLocalEngine({ hub: hubPlatform(refresh), log: vi.fn() }, 'unreachable')).toBeNull();
    expect(await reaskLocalEngine({ hub: hubPlatform(refresh), log: vi.fn() }, 'csrf')).toEqual({
      baseUrl: HUB.apiBase,
      token: HUB_PAGE_TOKEN,
      extraHeaders: { 'x-csrf-token': CSRF },
    });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('names the hub page business view, waits for it at start, and follows its changes', async () => {
    marker(HUB.apiBase);
    let ready = false;
    let change: ((business: string | null) => void) | undefined;
    let business: string | null = 'acme-co';
    const hub: PlatformHub = {
      ...hubPlatform(),
      business: () => business,
      businessReady: () =>
        Promise.resolve().then(() => {
          ready = true;
        }),
      onBusiness: (listener) => {
        change = listener;
        return () => undefined;
      },
    };
    const choice = await chooseLocalEngine({ hub, log: vi.fn() }, { ...HTTP_ON, hub: true });
    expect(ready).toBe(true);
    expect(choice.endpoint?.extraHeaders).toEqual({ 'x-csrf-token': CSRF, 'x-autohub-business': 'acme-co' });
    const pushed: unknown[] = [];
    hubEngineChanges({ hub })?.((engine) => pushed.push(engine.extraHeaders));
    business = null;
    change?.(null);
    expect(pushed).toEqual([{ 'x-csrf-token': CSRF }]);
    expect(hubEngineChanges({})).toBeNull();
  });
});

describe('the hub page in the worker', () => {
  it('resolves exactly the relay against its own origin; another base with the hub token is refused', () => {
    expect(localEngineBase({ baseUrl: HUB_PAGE_BASE, token: HUB_PAGE_TOKEN }, ORIGIN)).toBe(
      'https://hub.example/api/plugins/cuck/ui',
    );
    for (const baseUrl of [
      '/',
      '/api/plugins/cuck',
      '/api/plugins/cuck/ui/v1',
      'https://evil.example/api/plugins/cuck/ui',
    ]) {
      expect(localEngineBase({ baseUrl, token: HUB_PAGE_TOKEN }, ORIGIN), baseUrl).toBeNull();
    }
    expect(localEngineBearer({ baseUrl: HUB_PAGE_BASE, token: HUB_PAGE_TOKEN })).toBeNull();
  });

  it('only the hub page carries extra headers, and only a well-formed CSRF header', () => {
    const extraHeaders = { 'x-csrf-token': CSRF, authorization: 'Bearer stolen', cookie: 'x=1' };
    expect(localEngineHeaders({ baseUrl: HUB_PAGE_BASE, token: HUB_PAGE_TOKEN, extraHeaders })).toEqual({
      'x-csrf-token': CSRF,
    });
    expect(
      localEngineHeaders({ baseUrl: HUB_PAGE_BASE, token: HUB_PAGE_TOKEN, extraHeaders: { 'x-csrf-token': 'nope' } }),
    ).toEqual({});
    // The business view: a well-formed id or slug only (negative control: anything else is dropped).
    expect(
      localEngineHeaders({
        baseUrl: HUB_PAGE_BASE,
        token: HUB_PAGE_TOKEN,
        extraHeaders: { 'x-autohub-business': 'acme-co' },
      }),
    ).toEqual({ 'x-autohub-business': 'acme-co' });
    for (const bad of ['acme co', '../x', 'a'.repeat(129), '']) {
      expect(
        localEngineHeaders({
          baseUrl: HUB_PAGE_BASE,
          token: HUB_PAGE_TOKEN,
          extraHeaders: { 'x-autohub-business': bad },
        }),
        bad,
      ).toEqual({});
    }
    expect(
      localEngineHeaders({
        baseUrl: ENGINE_PAGE_BASE,
        token: ENGINE_PAGE_TOKEN,
        extraHeaders: { 'x-autohub-business': 'acme-co' },
      }),
    ).toEqual({});
    // Negative controls: the LAN page and an engine on loopback never send it.
    expect(localEngineHeaders({ baseUrl: ENGINE_PAGE_BASE, token: ENGINE_PAGE_TOKEN, extraHeaders })).toEqual({});
    expect(localEngineHeaders({ baseUrl: 'http://127.0.0.1:41234', token: 'a'.repeat(64), extraHeaders })).toEqual({});
  });
});

const ok = (): Response =>
  new Response(JSON.stringify({ projects: [] }), { headers: { 'content-type': 'application/json' } });
const refused = (): Response =>
  new Response(JSON.stringify({ error: 'server-sign-in-needed' }), {
    status: 401,
    headers: { 'content-type': 'application/json' },
  });

function recording(answers: (() => Response)[]) {
  const seen: Headers[] = [];
  const fetch = (_url: URL, init: RequestInit): Promise<Response> => {
    seen.push(new Headers(init.headers));
    return Promise.resolve((answers.shift() ?? ok)());
  };
  return { seen, fetch };
}

describe('HttpBackend on the hub page', () => {
  it('sends the CSRF header with every request and no authorization', async () => {
    const { seen, fetch } = recording([]);
    const backend = withClient(
      new HttpBackend({
        baseUrl: `${ORIGIN}${HUB.apiBase}`,
        bearer: null,
        extraHeaders: localEngineHeaders({
          baseUrl: HUB_PAGE_BASE,
          token: HUB_PAGE_TOKEN,
          extraHeaders: { 'x-csrf-token': CSRF },
        }),
        fetch,
      }),
    );
    await backend.listScratchProjects();
    expect(seen[0]?.get('x-csrf-token')).toBe(CSRF);
    expect(seen[0]?.get('authorization')).toBeNull();
  });

  it('negative control: the LAN page sends no CSRF header', async () => {
    const { seen, fetch } = recording([]);
    const backend = withClient(
      new HttpBackend({
        baseUrl: ORIGIN,
        bearer: null,
        extraHeaders: localEngineHeaders({
          baseUrl: ENGINE_PAGE_BASE,
          token: ENGINE_PAGE_TOKEN,
          extraHeaders: { 'x-csrf-token': CSRF },
        }),
        fetch,
      }),
    );
    await backend.listScratchProjects();
    expect(seen[0]?.get('x-csrf-token')).toBeNull();
  });

  const target = (renewed: boolean, csrf: string): EngineTarget => ({
    baseUrl: `${ORIGIN}${HUB.apiBase}`,
    bearer: null,
    extraHeaders: { 'x-csrf-token': csrf },
    ...(renewed ? { renewed: true } : {}),
  });

  it('a 401, renewed by the hub, is sent once more with the fresh CSRF token', async () => {
    const { seen, fetch } = recording([refused]);
    const fresh = 'd7'.repeat(32);
    const backend = withClient(
      new HttpBackend({
        baseUrl: `${ORIGIN}${HUB.apiBase}`,
        bearer: null,
        extraHeaders: { 'x-csrf-token': CSRF },
        fetch,
        reacquire: () => Promise.resolve(target(true, fresh)),
      }),
    );
    await expect(backend.listScratchProjects()).resolves.toEqual({ projects: [] });
    expect(seen.map((headers) => headers.get('x-csrf-token'))).toEqual([CSRF, fresh]);
  });

  it('negative control: the same relay, not renewed, leaves the 401 standing as a sign-out', async () => {
    const { seen, fetch } = recording([refused]);
    const backend = withClient(
      new HttpBackend({
        baseUrl: `${ORIGIN}${HUB.apiBase}`,
        bearer: null,
        extraHeaders: { 'x-csrf-token': CSRF },
        fetch,
        reacquire: () => Promise.resolve(target(false, CSRF)),
      }),
    );
    await expect(backend.listScratchProjects()).rejects.toMatchObject({ body: { code: 'signed_out' } });
    expect(seen).toHaveLength(1);
  });
});

/** A fake pair of windows: messages the "parent" got, and a way to send the frame a message from anywhere. */
function windows(parentPage: string | null = `${ORIGIN}/plugins/cuck`) {
  const listeners = new Set<(event: MessageEvent) => void>();
  const posted: { message: unknown; origin: string }[] = [];
  const parent = {
    postMessage: (message: unknown, origin: string) => {
      posted.push({ message, origin });
    },
  } as unknown as Pick<Window, 'postMessage'>;
  const self = {
    addEventListener: (_type: string, listener: (event: MessageEvent) => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: MessageEvent) => void) => listeners.delete(listener),
  } as unknown as Pick<Window, 'addEventListener' | 'removeEventListener'>;
  const env: HubBridgeEnvironment = {
    self,
    parent,
    origin: ORIGIN,
    parentPage: () => parentPage,
    framePage: () => `${ORIGIN}${BASE}chat`,
    timeoutMs: 50,
  };
  const send = (data: unknown, from: { origin?: string; source?: unknown } = {}): void => {
    const event = { data, origin: from.origin ?? ORIGIN, source: 'source' in from ? from.source : parent };
    for (const listener of listeners) listener(event as MessageEvent);
  };
  return { env, posted, send, parent };
}

describe('the bridge', () => {
  it('asks for the theme at start, and posts only to its own origin', () => {
    const w = windows();
    const bridge = createHubBridge(w.env);
    bridge.title('Chat');
    bridge.path('/code/p-1');
    bridge.openExternal('https://example.com/');
    bridge.toast({ title: 'Done', body: 'The turn finished' });
    expect(w.posted.map((p) => p.message)).toEqual([
      { type: HUB_MESSAGE.theme },
      { type: HUB_MESSAGE.business },
      { type: HUB_MESSAGE.fullscreen },
      { type: 'cuck-hub:title', title: 'Chat' },
      { type: 'cuck-hub:path', path: '/code/p-1' },
      { type: 'cuck-hub:open-external', url: 'https://example.com/' },
      { type: 'cuck-hub:toast', title: 'Done', body: 'The turn finished' },
    ]);
    expect(w.posted.every((p) => p.origin === ORIGIN)).toBe(true);
    bridge.dispose();
  });

  it('the business view: asked at start, followed on change, malformed ignored, waited for at most a moment', async () => {
    const w = windows();
    const bridge = createHubBridge({ ...w.env, businessWaitMs: 20 });
    const seen: (string | null)[] = [];
    bridge.onBusiness((business) => seen.push(business));
    const ready = bridge.businessReady();
    w.send({ type: HUB_MESSAGE.business, slug: 'acme-co' });
    await ready;
    expect(bridge.business()).toBe('acme-co');
    w.send({ type: HUB_MESSAGE.business, slug: 'acme-co' });
    // Negative controls: a malformed slug, and one from another origin, change nothing.
    w.send({ type: HUB_MESSAGE.business, slug: '../evil' });
    w.send({ type: HUB_MESSAGE.business, slug: 'other' }, { origin: 'https://evil.example' });
    w.send({ type: HUB_MESSAGE.business, slug: null });
    expect(seen).toEqual(['acme-co', null]);
    expect(bridge.business()).toBeNull();
    bridge.dispose();
    // A hub that never answers: the wait ends anyway, on no business.
    const silent = createHubBridge({ ...windows().env, businessWaitMs: 20 });
    await silent.businessReady();
    expect(silent.business()).toBeNull();
    silent.dispose();
  });

  it('a preview door (2.10): asked once, kept until shortly before it ends, malformed answers ignored', async () => {
    let clock = 1_000_000;
    const w = windows();
    const bridge = createHubBridge({ ...w.env, timeoutMs: 50, now: () => clock });
    const asking = bridge.previewDoor();
    const request = w.posted.at(-1)?.message as { type: string; id: string };
    expect(request.type).toBe(HUB_MESSAGE.previewDoor);
    // Negative controls: a door off the plugin's route, one from another origin, and an expired one change nothing.
    w.send({
      type: HUB_MESSAGE.previewDoor,
      id: request.id,
      base: '/api/plugins/other/x',
      expiresAt: clock + 3_600_000,
    });
    w.send(
      { type: HUB_MESSAGE.previewDoor, id: request.id, base: `${HUB.previewBase}d`, expiresAt: clock + 3_600_000 },
      { origin: 'https://evil.example' },
    );
    w.send({ type: HUB_MESSAGE.previewDoor, id: request.id, base: `${HUB.previewBase}d`, expiresAt: clock - 1 });
    w.send({ type: HUB_MESSAGE.previewDoor, id: request.id, base: `${HUB.previewBase}a/../b`, expiresAt: clock + 9e6 });
    const base = `${HUB.previewBase}person-1~1764400000000.1.mac`;
    w.send({ type: HUB_MESSAGE.previewDoor, id: request.id, base, expiresAt: clock + 3_600_000 });
    expect(await asking).toEqual({ ok: true, base, expiresAt: clock + 3_600_000 });
    const asked = w.posted.length;
    expect(await bridge.previewDoor()).toEqual({ ok: true, base, expiresAt: clock + 3_600_000 });
    expect(w.posted.length).toBe(asked);
    // Within the margin of its end: asked again.
    clock += 3_600_000 - HUB_PREVIEW_DOOR_MARGIN_MS + 1;
    void bridge.previewDoor();
    expect(w.posted.length).toBe(asked + 1);
    bridge.dispose();
  });

  it('a preview door refused says why; a hub page that never answers is unavailable', async () => {
    const w = windows();
    const bridge = createHubBridge({ ...w.env, timeoutMs: 20 });
    const asking = bridge.previewDoor();
    const request = w.posted.at(-1)?.message as { id: string };
    w.send({ type: HUB_MESSAGE.previewDoor, id: request.id, refusal: 'needs-update' });
    expect(await asking).toEqual({ ok: false, reason: 'needs-update' });
    bridge.dispose();
    const silent = createHubBridge({ ...windows().env, timeoutMs: 20 });
    expect(await silent.previewDoor()).toEqual({ ok: false, reason: 'unavailable' });
    silent.dispose();
  });

  it('no door from the hub page: the frame asks the door route itself (2026-12-15, iPhone)', async () => {
    // On the owner's iPhone the hub page fetched a door (200, a door's size) and the app never got it: the Preview tab
    // waited, then said the service was unavailable, while the desktop framed it. The frame is on the hub's origin
    // with its session cookie, so it asks the door route directly once the hub page gives none.
    const clock = 1_000_000;
    const base = `${HUB.previewBase}person-1~1764400000000.1.mac`;
    const asked: string[] = [];
    const direct = (body: unknown) => () => {
      asked.push('direct');
      return Promise.resolve(body);
    };
    // A hub page that never answers.
    const silent = createHubBridge({
      ...windows().env,
      timeoutMs: 20,
      now: () => clock,
      fetchDoor: direct({ base, expiresAt: clock + 3_600_000 }),
    });
    expect(await silent.previewDoor()).toEqual({ ok: true, base, expiresAt: clock + 3_600_000 });
    expect(asked).toEqual(['direct']);
    silent.dispose();
    // A hub page that answers "unavailable": asked directly too; the route's own refusal is said as it is.
    const w = windows();
    const refusing = createHubBridge({ ...w.env, timeoutMs: 20, fetchDoor: direct({ refusal: 'not-permitted' }) });
    const asking = refusing.previewDoor();
    const request = w.posted.at(-1)?.message as { id: string };
    w.send({ type: HUB_MESSAGE.previewDoor, id: request.id, refusal: 'unavailable' });
    expect(await asking).toEqual({ ok: false, reason: 'not-permitted' });
    refusing.dispose();
    // Negative controls: a hub page that says why (needs-update) is believed, and a direct answer that is no door
    // (malformed, or the request failing) leaves it unavailable.
    const v = windows();
    asked.length = 0;
    const old = createHubBridge({ ...v.env, timeoutMs: 20, fetchDoor: direct({ base, expiresAt: clock + 1 }) });
    const asking2 = old.previewDoor();
    v.send({
      type: HUB_MESSAGE.previewDoor,
      id: (v.posted.at(-1)?.message as { id: string }).id,
      refusal: 'needs-update',
    });
    expect(await asking2).toEqual({ ok: false, reason: 'needs-update' });
    expect(asked).toEqual([]);
    old.dispose();
    for (const fetchDoor of [
      direct({ base: '/api/plugins/other/x', expiresAt: 9e15 }),
      () => Promise.reject(new Error('offline')),
    ]) {
      const failing = createHubBridge({ ...windows().env, timeoutMs: 20, fetchDoor });
      expect(await failing.previewDoor()).toEqual({ ok: false, reason: 'unavailable' });
      failing.dispose();
    }
  });

  it('a session refresh resolves on the matching reply; no reply is a refusal', async () => {
    const w = windows();
    let clock = 1_000_000;
    const bridge = createHubBridge({ ...w.env, now: () => clock });
    const renewing = bridge.refreshSession();
    const request = w.posted.at(-1)?.message as { type: string; id: string };
    expect(request.type).toBe(HUB_MESSAGE.refreshSession);
    w.send({ type: HUB_MESSAGE.sessionRefreshed, id: 'not-it', ok: true });
    w.send({ type: HUB_MESSAGE.sessionRefreshed, id: request.id, ok: true });
    await expect(renewing).resolves.toBe(true);
    // Renewed a moment ago: the next ask is answered without asking the hub again.
    const asked = w.posted.length;
    await expect(bridge.refreshSession()).resolves.toBe(true);
    expect(w.posted).toHaveLength(asked);
    // Later, a hub that never answers is a refusal, and the next automatic ask waits; the person's still asks.
    clock += 60_000;
    await expect(bridge.refreshSession()).resolves.toBe(false);
    expect(w.posted).toHaveLength(asked + 1);
    await expect(bridge.refreshSession()).resolves.toBe(false);
    expect(w.posted).toHaveLength(asked + 1);
    await expect(bridge.refreshSession({ manual: true })).resolves.toBe(false);
    expect(w.posted.at(-1)?.message).toMatchObject({ type: HUB_MESSAGE.refreshSession, manual: true });
    bridge.dispose();
  });

  it('negative control: a message from another origin or another window is ignored', async () => {
    const w = windows();
    const bridge = createHubBridge(w.env);
    const themes: string[] = [];
    bridge.onTheme((theme) => themes.push(theme));
    const renewing = bridge.refreshSession();
    const request = w.posted.at(-1)?.message as { id: string };
    w.send({ type: HUB_MESSAGE.theme, theme: 'dark' }, { origin: 'https://evil.example' });
    w.send({ type: HUB_MESSAGE.theme, theme: 'dark' }, { source: {} });
    w.send({ type: HUB_MESSAGE.sessionRefreshed, id: request.id, ok: true }, { origin: 'https://evil.example' });
    await expect(renewing).resolves.toBe(false);
    expect(themes).toEqual([]);
    expect(bridge.theme()).toBeNull();
    w.send({ type: HUB_MESSAGE.theme, theme: 'dark' });
    expect(themes).toEqual(['dark']);
    w.send({ type: HUB_MESSAGE.theme, theme: 'purple' });
    expect(bridge.theme()).toBe('dark');
    bridge.dispose();
  });

  it('only app paths from the hub move the frame', () => {
    const w = windows();
    const bridge = createHubBridge(w.env);
    const paths: string[] = [];
    bridge.onPath((path) => paths.push(path));
    for (const path of ['/code/p-1', '//evil.example/x', 'https://evil.example/', 'chat', '/a\\b']) {
      w.send({ type: HUB_MESSAGE.path, path });
    }
    expect(paths).toEqual(['/code/p-1']);
    bridge.dispose();
  });

  it('a shareable link is the hub page with the app path in ?at=, or the frame when unframed', () => {
    expect(createHubBridge(windows().env).pageLink('/l/conversation/c-1')).toBe(
      'https://hub.example/plugins/cuck?at=%2Fl%2Fconversation%2Fc-1',
    );
    expect(createHubBridge(windows(null).env).pageLink('/l/x')).toBe(`${ORIGIN}${BASE}chat?at=%2Fl%2Fx`);
  });

  it('reads the hub CSRF token from its cookie, and nothing malformed', () => {
    expect(readHubCsrfToken(`a=1; csrf_token=${CSRF}; b=2`)).toBe(CSRF);
    expect(readHubCsrfToken('csrf_token=short')).toBeNull();
    expect(readHubCsrfToken('other=1')).toBeNull();
  });
});

describe('storage, switches, policy and compat', () => {
  it('prefixes every hub key cuck.hub.v1.*; this build keeps app.v1.*', () => {
    const hub = Object.values(storageKeysFor(HUB.storagePrefix));
    expect(hub.length).toBeGreaterThan(10);
    expect(hub.every((key) => key.startsWith('cuck.hub.v1.'))).toBe(true);
    expect(Object.values(STORAGE_KEYS).every((key) => key.startsWith(APP_STORAGE_PREFIX))).toBe(true);
  });

  it('theme-boot reads the hub keys it is given (and the app keys by default)', () => {
    const hubBoot = generateThemeBoot(brand, undefined, storageKeysFor(HUB.storagePrefix));
    expect(hubBoot).toContain('"cuck.hub.v1.theme"');
    expect(hubBoot).toContain('"cuck.hub.v1.personalize"');
    expect(hubBoot).not.toContain('"app.v1.theme"');
    expect(generateThemeBoot(brand)).toContain('"app.v1.theme"');
  });

  it('switches off the service-worker parts and self-update, leaving the config untouched', () => {
    const switches = {
      ...CAPABILITIES,
      offline: { shellCache: true },
      reach: { ...CAPABILITIES.reach, shareTarget: true },
    };
    const hub = hubCapabilities(switches);
    expect(hub.offline.shellCache).toBe(false);
    expect(hub.reach.shareTarget).toBe(false);
    expect(hub.lifecycle.autoUpdate).toBe(false);
    expect(hub.reach.deepLinks).toBe(CAPABILITIES.reach.deepLinks);
    expect(hub.code.localMode).toBe(true);
    expect(switches.offline.shellCache).toBe(true);
  });

  it('the hub policy may be framed by its own origin only; the web build by nobody', () => {
    expect(hubCspDirectives()['frame-ancestors']).toBe("'self'");
    expect(hubCspDirectives()['connect-src']).toBe("'self'");
    // The Preview tab frames the plugin's preview route on the hub's origin; the frame door clamps 'self' to the
    // plugin's own routes (AutoHUB's pluginFrameCsp), and an older hub to nothing.
    expect(hubCspDirectives()['frame-src']).toBe("'self'");
    expect(hubCspHeaderValue()).toContain("script-src 'self'");
    expect(hubCspHeaderValue()).not.toContain('unsafe');
    expect(cspHeaderValue('web')).toContain("frame-ancestors 'none'");
  });

  it('ui-compat names the engine and link versions this bundle needs', () => {
    expect(hubUiCompat('0.1.0', 'abc1234')).toEqual({
      ui: '0.1.0',
      build: 'abc1234',
      minEngineVersion: '0.1.0',
      minLinkVersion: '2.12',
      capability: 'hostedUi',
      frameBase: '/api/plugin-frames/cuck/app/',
      apiBase: '/api/plugins/cuck/ui',
    });
  });
});

describe('the hub page path follows the router', () => {
  function fakeRouter(pathname: string) {
    const listeners = new Set<(state: { location: { pathname: string; search: string; hash: string } }) => void>();
    const router = {
      state: { location: { pathname, search: '', hash: '' } },
      subscribe: (listener: (state: { location: { pathname: string; search: string; hash: string } }) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      navigate: vi.fn(() => Promise.resolve()),
    };
    const go = (next: string, search = ''): void => {
      router.state = { location: { pathname: next, search, hash: '' } };
      for (const listener of listeners) listener(router.state);
    };
    return { router, go };
  }

  it('tells the hub every app path (base taken off) and follows the paths the hub asks for', async () => {
    const { followHub } = await import('../../../src/app/hub-path.ts');
    const posted: string[] = [];
    let ask: ((path: string) => void) | undefined;
    const hub: PlatformHub = {
      ...hubPlatform(),
      postPath: (path) => posted.push(path),
      onPath: (listener) => {
        ask = listener;
        return () => undefined;
      },
    };
    const { router, go } = fakeRouter('/chat');
    const stop = followHub(hub, router as never);
    go('/code/p-1', '?tab=git');
    go('/code/p-1', '?tab=git');
    expect(posted).toEqual(['/chat', '/code/p-1?tab=git']);
    ask?.('/code/p-1?tab=git');
    expect(router.navigate).not.toHaveBeenCalled();
    ask?.('/chat/c-2');
    expect(router.navigate).toHaveBeenCalledWith('/chat/c-2');
    stop();
  });
});
