/**
 * The desktop app's own engine (local mode, docs/architecture/local-mode.md › Process model): api.worker's
 * HttpBackend pointed at `http://127.0.0.1:<port>` with the per-launch token as its bearer, instead of the base URL
 * a build is given. The main thread learns `{ baseUrl, token }` from `Platform.localEngine` (Tauri IPC) and hands it
 * over in the worker's init; the token then lives in this worker only, never in a URL or in storage.
 *
 * The endpoint is checked here as well as in Rust: only plain http on 127.0.0.1 with an explicit port, no path, no
 * credentials, no query. Anything else is refused (the build then falls back to its configured base URL, which a
 * local-mode build never reaches: every request fails and the app shows its error states).
 *
 * The LAN page (L.17): the same web build, opened on a phone, is served by the engine's LAN gateway, which marks the
 * page (`ENGINE_PAGE_META`). The main thread then hands over the RELATIVE base `/` with `ENGINE_PAGE_TOKEN`: the
 * worker resolves it against its own origin (the gateway's) and sends NO bearer (`localEngineBearer` answers null).
 * The page's session cookie lets the phone in (when the gateway has a password) and the gateway puts the real launch
 * token on every request and socket upgrade it forwards, so the phone never holds it. There is nothing to refresh on
 * either path (L.13): the launch token lives as long as its engine.
 *
 * The hub page (config/hub.ts, docs/architecture/hub-build.md): the hub build, framed by AutoHUB's cuck plugin, carries
 * `<meta name="cuck-hosted-by-hub" content="/api/plugins/cuck/ui">`. The main thread hands over exactly that relative
 * base with `HUB_PAGE_TOKEN` and the hub's CSRF token as an extra header: the hub's session cookie is the credential
 * (the worker's same-origin fetches carry it), the plugin relays to the person's own app, and the hub refuses a write
 * without the double-submit header. No bearer is sent. Any other base with the hub's token is refused.
 */
import { HUB, HUB_BUSINESS, HUB_CSRF_TOKEN } from '../../../config/hub.ts';

/**
 * Why the worker asks where the engine is now (`engine.lost`): the engine refused the credential (a 401, a socket
 * closed 4401), the hub refused a stale CSRF token (403), or the engine could not be reached at all (a network
 * failure). On the hub page only `unauthorized` may ask the hub to renew its sign-in: an engine that is restarting is
 * not a sign-in that ended (incident 2026-12-01).
 */
export type EngineLossReason = 'unauthorized' | 'csrf' | 'unreachable';

/** What the main thread hands over: where the engine listens, the launch token, and the person's press key. */
export interface LocalEngineInit {
  readonly baseUrl: string;
  readonly token: string;
  /**
   * The desktop window's press key (`PERSON_PRESS_HEADER`): only the app's own window holds it (the engine says it
   * once on the app's pipe, never in a file or the environment), so a press it carries is the person's. Absent on an
   * engine another launcher holds, on the LAN page (its gateway adds it for a signed-in page) and in a browser.
   */
  readonly press?: string;
  /**
   * Headers every request carries besides the credential: on the hub page only, the hub's CSRF header and its
   * business view (`localEngineHeaders` drops anything else). Absent everywhere else.
   */
  readonly extraHeaders?: Readonly<Record<string, string>>;
  /**
   * The hub page's sign-in was just renewed (the main thread asked the hub, src/platform/hub.ts): a request that got a
   * 401 is sent once more even though the address and the bearer are the same.
   */
  readonly renewed?: boolean;
}

/**
 * The header that marks a request as the person's own press in the app's window (hub API 2.3: Approve / Publish on a
 * hub card). Its value is a per-launch key a session's process cannot read: the launch token is in the app folder's
 * attach file, which a session running on this machine can open, so the token alone never proves a person pressed
 * (server/core/auth/person-press.ts).
 */
export const PERSON_PRESS_HEADER = 'x-cuck-person-press' as const;

/** A press key is 32 random bytes as hex, like the launch token. */
export const PERSON_PRESS_KEY = /^[0-9a-f]{64}$/;

/** The press key to send for `init`, or null (none handed over, or not a well-formed one). */
export function localEnginePress(init: LocalEngineInit): string | null {
  return init.press !== undefined && PERSON_PRESS_KEY.test(init.press) ? init.press : null;
}

/**
 * The organisation this device chose to act in (accounts phase 2e; src/api/contract/organizations.ts): every request
 * carries it as this header, and the realtime socket as `?account=` (ACCOUNT_PARAM) in its URL, because a browser's
 * WebSocket cannot set a header. The engine honours it only for a member (anyone else's request is in their personal
 * organisation), so it grants nothing; the LAN gateway and the AutoHUB page door let exactly this `x-cuck-*` through.
 */
export const ACCOUNT_HEADER = 'x-cuck-account' as const;

/** The realtime socket URL's query parameter that names the chosen organisation (ACCOUNT_HEADER's twin). */
export const ACCOUNT_PARAM = 'account' as const;

/**
 * An organisation id as the engine makes them (a UUID, or a fixed id like the first person's): what a stored choice
 * must look like before it goes in a header (a stray value with a line break would make every request throw).
 */
const ACCOUNT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** The chosen organisation to send for `value`, or null (none chosen, or not a well-formed id). */
export function accountChoiceOf(value: unknown): string | null {
  return typeof value === 'string' && ACCOUNT_ID.test(value) ? value : null;
}

/** `<meta name=…>` the engine's LAN gateway adds to the page it serves (server/core/lan/gateway.ts). */
export const ENGINE_PAGE_META = 'cuck-served-by-engine' as const;

/**
 * Where a page the engine serves changes its own password (server/core/lan/page-password.ts): the one write a page
 * signed in by password may make to its door (docs/architecture/lan-page.md › The page's own "Change password").
 */
export const ENGINE_PAGE_PASSWORD_PATH = '/__lan/password' as const;

/** The placeholder token of a page the engine serves: it marks the init, and is never sent (the gateway adds the real one). */
export const ENGINE_PAGE_TOKEN = 'served-by-the-engine-gateway' as const;

/** The API base of a page the engine serves: relative, so it is the page's own origin. */
export const ENGINE_PAGE_BASE = '/';

/** The placeholder token of the hub page: it marks the init, and is never sent (the hub's cookie is the credential). */
export const HUB_PAGE_TOKEN = 'served-by-the-hub' as const;

/** The API base of the hub page (`HUB.apiBase`): relative, so it is the hub's own origin. */
export const HUB_PAGE_BASE: string = HUB.apiBase;

/**
 * The only headers the hub page may add, each with the shape its value must have: its CSRF double-submit header, and
 * the business view the hub page is in.
 */
const HUB_PAGE_HEADERS: readonly (readonly [string, RegExp])[] = [
  [HUB.csrf.header, HUB_CSRF_TOKEN],
  [HUB.business.header, HUB_BUSINESS],
];

/** The token the engine checks is 32 random bytes as hex (src-tauri/src/engine.rs `random_hex`). */
const TOKEN = /^[0-9a-f]{64}$/;
const LOOPBACK_BASE = /^http:\/\/127\.0\.0\.1:(\d{1,5})$/;
const LOCAL = {
  /** The only origin the engine is reached at (a port follows). */
  loopback: 'http://127.0.0.1:',
} as const;

/**
 * A relative API base (`/`, `/api`) resolved against the worker's own origin; an absolute one is returned as it is.
 * Null for a relative base with no http(s) origin to resolve it against.
 */
export function resolveApiBase(base: string, selfOrigin: string | null): string | null {
  if (!base.startsWith('/')) return base;
  if (selfOrigin === null || !/^https?:\/\/[^/]+$/.test(selfOrigin)) return null;
  return (selfOrigin + base).replace(/\/+$/, '');
}

/**
 * The engine's base URL when `init` is a well-formed loopback endpoint, or the page's own origin for a page the
 * engine serves (`ENGINE_PAGE_BASE` with `ENGINE_PAGE_TOKEN`); otherwise `null`.
 */
export function localEngineBase(init: LocalEngineInit, selfOrigin: string | null = null): string | null {
  if (init.token === HUB_PAGE_TOKEN) {
    return init.baseUrl === HUB_PAGE_BASE ? resolveApiBase(init.baseUrl, selfOrigin) : null;
  }
  if (init.token === ENGINE_PAGE_TOKEN) {
    return init.baseUrl === ENGINE_PAGE_BASE ? resolveApiBase(init.baseUrl, selfOrigin) : null;
  }
  const match = LOOPBACK_BASE.exec(init.baseUrl);
  if (!match || !TOKEN.test(init.token)) return null;
  const port = Number(match[1]);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return null;
  return `${LOCAL.loopback}${String(port)}`;
}

/**
 * The bearer HttpBackend sends: the launch token for an engine on loopback; null for a page the engine serves (the
 * page's cookie is its credential and the gateway adds the token). Call it only on an `init` `localEngineBase`
 * accepted.
 */
export function localEngineBearer(init: LocalEngineInit): string | null {
  return init.token === ENGINE_PAGE_TOKEN || init.token === HUB_PAGE_TOKEN ? null : init.token;
}

/**
 * The extra headers HttpBackend sends for `init`: on the hub page, its CSRF header when the value is a well-formed hub
 * token and its business view when that is a well-formed id or slug; nothing on any other path (a stray header never reaches an engine or the LAN gateway).
 */
export function localEngineHeaders(init: LocalEngineInit): Readonly<Record<string, string>> {
  if (init.token !== HUB_PAGE_TOKEN || init.extraHeaders === undefined) return {};
  const headers: Record<string, string> = {};
  for (const [name, shape] of HUB_PAGE_HEADERS) {
    const value = init.extraHeaders[name];
    if (value !== undefined && shape.test(value)) headers[name] = value;
  }
  return headers;
}
