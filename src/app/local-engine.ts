/**
 * Which backend the desktop app's API worker talks to in local mode (docs/architecture/local-mode.md › Process
 * model). A build whose backend is http (`__API_MODE__`) with `CAPABILITIES.code.localMode` on, running in the
 * desktop app, asks `Platform.localEngine` where its engine listens and hands `{ baseUrl, token }` to api.worker,
 * whose HttpBackend then sends every request there with the launch token (src/api/worker/local-engine.ts).
 *
 * The engine was started when the app launched (src-tauri/src/engine.rs `start_at_launch`), before this page
 * loaded, so this usually answers at once; a first launch waits for the engine's migrations. A failure is logged as a
 * code and the app renders anyway: its requests then fail and every page shows its own error state.
 *
 * The same build opened on a phone through the LAN page (L.17) has no `Platform.localEngine`: the engine's gateway
 * served it and marked it (`ENGINE_PAGE_META`), so the worker talks to the page's own origin with a relative base
 * and a placeholder token the gateway replaces with the launch token (src/api/worker/local-engine.ts).
 *
 * The hub build (config/hub.ts) is framed by AutoHUB's cuck plugin: its index.html carries `HUB.marker` with the relay's
 * base as its content, and `Platform.hub` is the bridge to the hub's page. The worker then talks to exactly that base
 * with the hub's CSRF header, its business view (`x-autohub-business`, followed when it changes) and no bearer (the
 * hub's session cookie is the credential); a marker naming any other base
 * is refused (`unavailable`), and neither the LAN page's marker nor a `Platform.localEngine` counts there. After a 401
 * the worker asks again: the hub's page renews its sign-in and the request is sent once more (`reaskLocalEngine`).
 * Only a 401 does: an engine that is restarting or unreachable (a 502/503, a network failure) is not a sign-in that
 * ended, and asking the hub to renew it then is what spent AutoHUB's refresh limit on 2026-12-01.
 */
import { CAPABILITIES } from '../../config/capabilities.ts';
import { HUB, HUB_BUSINESS, HUB_CSRF_TOKEN } from '../../config/hub.ts';
import {
  ENGINE_PAGE_BASE,
  ENGINE_PAGE_META,
  ENGINE_PAGE_TOKEN,
  HUB_PAGE_BASE,
  type EngineLossReason,
  HUB_PAGE_TOKEN,
  type LocalEngineInit,
} from '../api/worker/local-engine.ts';
import type { LocalEngineEndpoint, Platform, PlatformHub } from '../platform/types.ts';

/** `off`: this build or host has no local engine; `connected`: the worker talks to it; `unavailable`: it failed. */
export type LocalEngineState = 'off' | 'connected' | 'unavailable';

export interface LocalEngineChoice {
  readonly state: LocalEngineState;
  readonly endpoint?: LocalEngineInit;
}

/** The build's switches (defaults: `__API_MODE__` and `CAPABILITIES.code`; tests pass their own). */
export interface LocalEngineBuild {
  readonly apiMode?: 'mock' | 'http';
  readonly code?: { readonly enabled: boolean; readonly localMode: boolean };
  /** Whether the engine's LAN gateway served this page (default: its `<meta>` marker is in the document). */
  readonly servedByEngine?: boolean;
  /** Whether this is the hub build (default: `__HUB_BUILD__`). */
  readonly hub?: boolean;
  /** The hub marker's content (default: read from the document; null when absent). */
  readonly hostedByHub?: string | null;
}

/** Whether the engine's LAN gateway served this document (server/core/lan/gateway.ts adds the marker). */
export function servedByEngine(doc: Pick<Document, 'querySelector'> | undefined = globalThis.document): boolean {
  return (doc.querySelector(`meta[name="${ENGINE_PAGE_META}"]`) ?? null) !== null;
}

/** The content of the hub build's marker (`<meta name="cuck-hosted-by-hub" content=…>`), or null when absent. */
export function hostedByHub(doc: Pick<Document, 'querySelector'> | undefined = globalThis.document): string | null {
  return doc.querySelector(`meta[name="${HUB.marker}"]`)?.getAttribute('content') ?? null;
}

/**
 * The hub page's endpoint: the relay's base, its placeholder token, the CSRF header (when the cookie has one) and the
 * business view (when the hub page is in one).
 */
function hubEndpoint(hub: Pick<PlatformHub, 'csrfToken' | 'business'>, renewed: boolean): LocalEngineInit {
  const csrf = hub.csrfToken();
  const business = hub.business();
  const extraHeaders: Record<string, string> = {
    ...(csrf !== null && HUB_CSRF_TOKEN.test(csrf) ? { [HUB.csrf.header]: csrf } : {}),
    ...(business !== null && HUB_BUSINESS.test(business) ? { [HUB.business.header]: business } : {}),
  };
  return {
    baseUrl: HUB_PAGE_BASE,
    token: HUB_PAGE_TOKEN,
    ...(Object.keys(extraHeaders).length > 0 ? { extraHeaders } : {}),
    ...(renewed ? { renewed: true } : {}),
  };
}

/**
 * The hub page's endpoint again whenever its business view changes (the person switched business in the hub): the
 * main thread pushes it to the worker unasked (`retargetEngine`), so the next requests name the new business. Null
 * off the hub page.
 */
export function hubEngineChanges(
  platform: Pick<Platform, 'hub'>,
): ((listener: (engine: LocalEngineInit) => void) => () => void) | null {
  const hub = platform.hub;
  if (!hub) return null;
  return (listener) => {
    // The hub's CSRF cookie changes under a page left open (it lasts a day; a sign-in or sign-out replaces it), and the
    // worker cannot read cookies: the page looks every couple of seconds and sends the new token on (2026-11-26).
    let token = hub.csrfToken();
    const offBusiness = hub.onBusiness(() => {
      token = hub.csrfToken();
      listener(hubEndpoint(hub, false));
    });
    const timer = setInterval(() => {
      const now = hub.csrfToken();
      if (now === token) return;
      token = now;
      listener(hubEndpoint(hub, false));
    }, HUB_CSRF_POLL_MS);
    return () => {
      offBusiness();
      clearInterval(timer);
    };
  };
}

/** How often the hub page re-reads the hub's CSRF cookie. */
export const HUB_CSRF_POLL_MS = 2_000;

/** Whether this build talks to a local engine at all (build-time constants: false folds the rest away). */
export function localEngineBuild(build: LocalEngineBuild = {}): boolean {
  const { apiMode = __API_MODE__, code = CAPABILITIES.code } = build;
  return apiMode === 'http' && code.enabled && code.localMode;
}

/** What the worker is handed: the endpoint, with the window's press key when the app has one. */
function initOf(endpoint: LocalEngineEndpoint): LocalEngineInit {
  const init = { baseUrl: endpoint.baseUrl, token: endpoint.token };
  return endpoint.press === undefined ? init : { ...init, press: endpoint.press };
}

export async function chooseLocalEngine(
  platform: Pick<Platform, 'localEngine' | 'log' | 'hub'>,
  build: LocalEngineBuild = {},
): Promise<LocalEngineChoice> {
  if (!localEngineBuild(build)) return { state: 'off' };
  if (build.hub ?? __HUB_BUILD__ === true) {
    // The hub page: only its own marker, naming exactly the relay, with the bridge to the hub's page.
    const marker = 'hostedByHub' in build ? (build.hostedByHub ?? null) : hostedByHub();
    if (marker !== HUB_PAGE_BASE || !platform.hub) {
      platform.log('warn', 'hub.page.refused', { marker: marker === null ? 'absent' : 'other-base' });
      return { state: 'unavailable' };
    }
    // Its business view first (the parent answers at once), so the first requests already name it.
    await platform.hub.businessReady();
    return { state: 'connected', endpoint: hubEndpoint(platform.hub, false) };
  }
  if (!platform.localEngine) {
    // A browser on the person's network, on the page the engine serves: the relative base, the gateway's token.
    if (build.servedByEngine ?? servedByEngine()) {
      return { state: 'connected', endpoint: { baseUrl: ENGINE_PAGE_BASE, token: ENGINE_PAGE_TOKEN } };
    }
    return { state: 'off' };
  }
  try {
    const endpoint = await platform.localEngine.endpoint();
    return { state: 'connected', endpoint: initOf(endpoint) };
  } catch (reason) {
    const code = reason instanceof Error ? reason.message : 'engine-unavailable';
    platform.log('warn', 'engine.unavailable', { code });
    return { state: 'unavailable' };
  }
}

/**
 * Where the engine listens NOW (L.10): the holder's token and port change when another launcher's engine takes over,
 * so the worker asks again after a 401 or a lost connection. Null when the host has none or it cannot be reached
 * (logged as a code); a page the engine serves has nothing to re-ask (its gateway holds the token).
 *
 * The hub page has one address (the relay), so only `reason` decides: a refused sign-in (`unauthorized`) asks the
 * hub's page to renew it (held back after a refusal, src/platform/hub-session-refresh.ts); a stale CSRF token
 * (`csrf`) is the endpoint read again from the cookie now; an unreachable relay or engine (`unreachable`) is nothing
 * the hub's sign-in can fix: null, and the request fails as it did.
 */
export async function reaskLocalEngine(
  platform: Pick<Platform, 'localEngine' | 'log' | 'hub'>,
  reason: EngineLossReason,
): Promise<LocalEngineInit | null> {
  if (platform.hub) {
    if (reason === 'unreachable') return null;
    if (reason === 'csrf') return hubEndpoint(platform.hub, false);
    // The hub page: the same relay; ask the hub's page to renew its sign-in, then send the request once more.
    const renewed = await platform.hub.refreshSession().catch(() => false);
    if (!renewed) platform.log('warn', 'hub.session.refresh.refused');
    return renewed ? hubEndpoint(platform.hub, true) : null;
  }
  if (!platform.localEngine) return null;
  try {
    return initOf(await platform.localEngine.endpoint());
  } catch (reason) {
    platform.log('warn', 'engine.reask.failed', {
      code: reason instanceof Error ? reason.message : 'engine-unavailable',
    });
    return null;
  }
}
