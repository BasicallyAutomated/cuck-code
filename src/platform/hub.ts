/**
 * The hub platform (the hub build only, config/hub.ts; docs/architecture/hub-build.md): this app framed by AutoHUB's
 * cuck plugin, on the hub's own origin. It is the web platform with the parts that must go through the hub's page
 * instead, over one postMessage bridge to the parent (`createHubBridge`):
 *  - the tab's title and the app's path (`cuck-hub:title`, `cuck-hub:path`): the hub's tab and URL follow the frame,
 *    and the hub's back/forward (a `cuck-hub:path` from the parent) moves it;
 *  - the theme (`cuck-hub:theme`): the hub's resolved theme is this app's "system" theme;
 *  - external links (`cuck-hub:open-external`) and system notifications, which become hub toasts (`cuck-hub:toast`);
 *  - the sign-in (`cuck-hub:refresh-session` → `cuck-hub:session-refreshed { id, ok, retryAfterMs? }`): the hub's
 *    15-minute access cookie is the credential of every request, so a request the relay refused (401) asks the parent
 *    to refresh it and tries again: once at a time across every tab, with backoff after a refusal, and quiet after a
 *    few (./hub-session-refresh.ts). An engine that is restarting or unreachable never asks (incident 2026-12-01);
 *  - the business view (`cuck-hub:business { slug }`, asked at start and sent again whenever it changes): the hub
 *    page's `/b/<slug>/` view, which every request names in `x-autohub-business` (null: the page is in none);
 *  - shareable links: the hub's page URL with the app's path in `?at=`;
 *  - previews (hub API 2.10, `cuck-hub:preview-door { id }` → `cuck-hub:preview-door { id, base, expiresAt }` or
 *    `{ id, refusal }`): the path the plugin serves this app's previews under, kept until shortly before it ends;
 *  - the hub's shell fullscreen (`cuck-hub:fullscreen`, asked once at start with no `on`): the hub says
 *    `{ on, available }` then and on change, the app's Full screen toggle (the account menu) asks `{ on }`, and an Esc
 *    nothing else took asks `{ on: false }`;
 *    while the toggle is on screen the app says so (`cuck-hub:fullscreen-toggle { offered }`), and the hub then draws
 *    no Exit control over the app.
 * Every message is `{ type, ...payload }`. Only messages from the parent window on this very origin are read, and every
 * message goes only to that origin. No LAN page password here: that marker is never in this document.
 */
import { HUB, HUB_BUSINESS, HUB_CSRF_TOKEN } from '../../config/hub.ts';
import { STORAGE_KEYS } from '../../config/storage-keys.ts';
import { toAllowedExternalUrl } from '../lib/external-url.ts';
import type {
  HubFullscreenState,
  HubPreviewDoor,
  HubPreviewRefusal,
  NotificationPermissionState,
  Platform,
  PlatformHub,
  PlatformHubFullscreen,
  PlatformNotifications,
  ResolvedTheme,
  SystemNotification,
} from './types.ts';
import {
  browserRefreshShared,
  createHubRefreshGovernor,
  type HubRefreshAnswer,
  type HubRefreshShared,
  type HubRefreshState,
} from './hub-session-refresh.ts';
import { createWebPlatform } from './web.ts';

/** The bridge's message types (the plugin's `hosted/bridge.ts` speaks the same names). */
export const HUB_MESSAGE = {
  title: 'cuck-hub:title',
  path: 'cuck-hub:path',
  theme: 'cuck-hub:theme',
  openExternal: 'cuck-hub:open-external',
  toast: 'cuck-hub:toast',
  refreshSession: 'cuck-hub:refresh-session',
  sessionRefreshed: 'cuck-hub:session-refreshed',
  business: 'cuck-hub:business',
  previewDoor: 'cuck-hub:preview-door',
  fullscreen: 'cuck-hub:fullscreen',
  fullscreenToggle: 'cuck-hub:fullscreen-toggle',
} as const;

/** The query parameter of the hub's page that names the frame's path (`/plugins/cuck?at=/code/<id>`). */
export const HUB_AT_PARAM = 'at';

/** How long a session refresh may take before the app treats it as refused. */
export const HUB_REFRESH_TIMEOUT_MS = 10_000;

/** The longest "not before" the hub's answer may set on the next ask. */
const HUB_RETRY_AFTER_MAX_MS = 60 * 60_000;

/** A bridge's own record when no tabs share one (tests, a page without storage): one tab, no lock needed. */
function unsharedRefresh(): HubRefreshShared {
  let state: HubRefreshState | null = null;
  return {
    exclusive: (task) => task(),
    read: () => state,
    write: (next) => {
      state = next;
    },
  };
}

/**
 * How long the app waits at start for the hub page to say its business view before its first request (the parent
 * answers at once; a parent that never does leaves the requests on the sign-in's business, and a later answer still
 * moves them).
 */
export const HUB_BUSINESS_WAIT_MS = 1000;

/** A preview door is asked again this long before it ends (a frame opened on it then has that long). */
export const HUB_PREVIEW_DOOR_MARGIN_MS = 10 * 60_000;

/**
 * How long the hub's page is given to answer a door when the frame can ask the route itself (2026-12-15: on an
 * iPhone the hub's page fetched a door and the app never had it; the Preview tab waited, then said "unavailable").
 */
export const HUB_PREVIEW_DOOR_WAIT_MS = 3000;

/**
 * How long the Full screen toggle may be off screen before the hub is told it is gone (and draws its own Exit again): a
 * page change unmounts the header that holds it and mounts the next one, sometimes after its code has loaded.
 */
export const HUB_FULLSCREEN_TOGGLE_GRACE_MS = 2000;

/** A door the hub's page may answer: the plugin's preview route and one door segment (the plugin's grant capability). */
const PREVIEW_DOOR = /^[A-Za-z0-9_~.-]{1,256}$/;
const isDoorBase = (base: string): boolean =>
  base.startsWith(HUB.previewBase) && PREVIEW_DOOR.test(base.slice(HUB.previewBase.length));
const PREVIEW_REFUSALS: ReadonlySet<string> = new Set<HubPreviewRefusal>([
  'needs-update',
  'not-permitted',
  'unavailable',
]);

/** The hub page's preview-door answer, checked: a door on the plugin's route, or a known refusal; null otherwise. */
export function parsePreviewDoor(message: Readonly<Record<string, unknown>>, nowMs: number): HubPreviewDoor | null {
  const base = message['base'];
  const expiresAt = message['expiresAt'];
  if (typeof base === 'string' && isDoorBase(base)) {
    const ends =
      typeof expiresAt === 'number' ? expiresAt : typeof expiresAt === 'string' ? Date.parse(expiresAt) : NaN;
    return Number.isFinite(ends) && ends > nowMs ? { ok: true, base, expiresAt: ends } : null;
  }
  const refusal = message['refusal'];
  return typeof refusal === 'string' && PREVIEW_REFUSALS.has(refusal)
    ? { ok: false, reason: refusal as HubPreviewRefusal }
    : null;
}

/** The windows the bridge talks between (the browser's, or a test's). */
export interface HubBridgeEnvironment {
  /** This document's window: where the parent's messages arrive. */
  readonly self: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  /** The parent window (the hub's page); null when this document is not framed. */
  readonly parent: Pick<Window, 'postMessage'> | null;
  /** This document's origin: the only origin messages are read from and sent to. */
  readonly origin: string;
  /** The hub page's URL without its query (for shareable links), or null when it cannot be read. */
  readonly parentPage: () => string | null;
  /** This frame's own URL without its query (the fallback for shareable links). */
  readonly framePage: () => string;
  readonly timeoutMs?: number;
  /** The clock (ms since the epoch): a preview door's expiry is read against it. */
  readonly now?: () => number;
  /** How long `businessReady` waits (default `HUB_BUSINESS_WAIT_MS`). */
  readonly businessWaitMs?: number;
  /** How long the toggle may be gone before the hub hears it (default `HUB_FULLSCREEN_TOGGLE_GRACE_MS`). */
  readonly toggleGraceMs?: number;
  /** What the tabs share about asking the hub to renew its sign-in (default: this bridge's own, unshared). */
  readonly refreshShared?: HubRefreshShared;
  /** The hub's CSRF cookie now (default: none): a new one is a new sign-in, so earlier refusals no longer count. */
  readonly csrf?: () => string | null;
  /** Jitter's source (default `Math.random`). */
  readonly random?: () => number;
  /**
   * The door route asked by this frame itself (same origin, the hub's session cookie: `GET <apiBase>/preview-door`),
   * its JSON body or null: the way to a door when the hub's page gives none (absent: the hub's page only).
   */
  readonly fetchDoor?: () => Promise<unknown>;
}

export interface HubBridge {
  title(title: string): void;
  path(path: string): void;
  openExternal(url: string): void;
  toast(notification: SystemNotification): void;
  /**
   * Asks the hub to renew its sign-in, within ./hub-session-refresh.ts's rules (`manual`: the person asked, past any
   * backoff); true once it says it did (or another tab just did), false when refused, held back, unframed or timed out.
   */
  refreshSession(options?: { readonly manual?: boolean }): Promise<boolean>;
  /** The theme the hub last said (null: not yet), and its changes. */
  theme(): ResolvedTheme | null;
  onTheme(listener: (theme: ResolvedTheme) => void): () => void;
  /** Paths the hub asks the frame to show (its own back/forward, a deep link opened in the hub). */
  onPath(listener: (path: string) => void): () => void;
  /** The hub page's business view (its slug); null when it is in none or has not said yet. */
  business(): string | null;
  /** Resolves once the hub has said its business view, or after `businessWaitMs`. */
  businessReady(): Promise<void>;
  onBusiness(listener: (business: string | null) => void): () => void;
  /** The hub URL that opens `path` (an app path, `/l/…`) in the frame. */
  pageLink(path: string): string;
  /** The hub's preview door (2.10): asked once, kept until `HUB_PREVIEW_DOOR_MARGIN_MS` before it ends. */
  previewDoor(): Promise<HubPreviewDoor>;
  /** The hub's shell fullscreen: its state, asking for it, the toggle's offer (`PlatformHubFullscreen`). */
  readonly fullscreen: PlatformHubFullscreen;
  /**
   * An Esc that nothing in the app took (`watchFreeEscape`): leaves the hub's fullscreen when it is on. True when it
   * asked. The hub's own Esc never hears a key pressed in this frame.
   */
  escape(): boolean;
  /** This document is going away (`pagehide`): the hub is told at once that the toggle is gone. */
  leaving(): void;
  dispose(): void;
}

type Inbound = Readonly<Record<string, unknown>> & { readonly type: string };

function inbound(data: unknown): Inbound | null {
  if (typeof data !== 'object' || data === null) return null;
  const type = (data as { readonly type?: unknown }).type;
  return typeof type === 'string' && type.startsWith('cuck-hub:') ? (data as Inbound) : null;
}

/** An app path the hub may ask for: absolute, one leading slash, no scheme or host. */
export function isAppPath(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\');
}

export function createHubBridge(env: HubBridgeEnvironment): HubBridge {
  const timeoutMs = env.timeoutMs ?? HUB_REFRESH_TIMEOUT_MS;
  let theme: ResolvedTheme | null = null;
  const themeListeners = new Set<(theme: ResolvedTheme) => void>();
  const pathListeners = new Set<(path: string) => void>();
  const pending = new Map<string, (answer: HubRefreshAnswer) => void>();
  const doorsPending = new Map<string, (door: HubPreviewDoor) => void>();
  let door: { readonly answer: Promise<HubPreviewDoor>; readonly keepUntil: () => number } | undefined;
  const now = env.now ?? Date.now;
  let counter = 0;
  let business: string | null = null;
  let businessSaid = false;
  const businessListeners = new Set<(business: string | null) => void>();
  let saidBusiness: () => void = () => undefined;
  const businessSaidOnce = new Promise<void>((resolve) => {
    saidBusiness = resolve;
  });
  let fullscreen: HubFullscreenState | null = null;
  const fullscreenListeners = new Set<() => void>();
  // The toggle's offer: how many are on screen, what the hub was last told, and the grace before it hears "gone".
  const toggleGraceMs = env.toggleGraceMs ?? HUB_FULLSCREEN_TOGGLE_GRACE_MS;
  let toggles = 0;
  let toldOffered = false;
  let toggleGone: ReturnType<typeof setTimeout> | undefined;

  const post = (message: Readonly<Record<string, unknown>> & { readonly type: string }): void => {
    env.parent?.postMessage(message, env.origin);
  };
  const tellToggle = (offered: boolean): void => {
    if (toggleGone !== undefined) clearTimeout(toggleGone);
    toggleGone = undefined;
    if (offered === toldOffered) return;
    toldOffered = offered;
    post({ type: HUB_MESSAGE.fullscreenToggle, offered });
  };

  const onMessage = (event: MessageEvent): void => {
    if (env.parent === null || event.source !== env.parent || event.origin !== env.origin) return;
    const message = inbound(event.data);
    if (message === null) return;
    switch (message.type) {
      case HUB_MESSAGE.theme: {
        const next = message['theme'];
        if (next !== 'light' && next !== 'dark') return;
        theme = next;
        for (const listener of themeListeners) listener(next);
        return;
      }
      case HUB_MESSAGE.path: {
        const path = message['path'];
        if (!isAppPath(path)) return;
        for (const listener of pathListeners) listener(path);
        return;
      }
      case HUB_MESSAGE.business: {
        // `slug` is a business id or slug, or null (no business view); anything else is ignored.
        const next = message['slug'];
        if (next !== null && (typeof next !== 'string' || !HUB_BUSINESS.test(next))) return;
        const changed = !businessSaid || next !== business;
        business = next;
        businessSaid = true;
        saidBusiness();
        if (changed) for (const listener of businessListeners) listener(next);
        return;
      }
      case HUB_MESSAGE.fullscreen: {
        // `{ on, available }`, both booleans; anything else is ignored.
        const on = message['on'];
        const available = message['available'];
        if (typeof on !== 'boolean' || typeof available !== 'boolean') return;
        const changed = fullscreen?.on !== on || fullscreen.available !== available;
        fullscreen = { on, available };
        // A page that (re)tells its state hears the toggle again: a page that missed the offer never leaves it unsaid.
        if (toldOffered) post({ type: HUB_MESSAGE.fullscreenToggle, offered: true });
        if (changed) for (const listener of fullscreenListeners) listener();
        return;
      }
      case HUB_MESSAGE.previewDoor: {
        const id = message['id'];
        const resolve = typeof id === 'string' ? doorsPending.get(id) : undefined;
        const answer = parsePreviewDoor(message, now());
        if (resolve === undefined || answer === null) return;
        doorsPending.delete(id as string);
        resolve(answer);
        return;
      }
      case HUB_MESSAGE.sessionRefreshed: {
        const id = message['id'];
        const resolve = typeof id === 'string' ? pending.get(id) : undefined;
        if (resolve === undefined) return;
        pending.delete(id as string);
        const wait = message['retryAfterMs'];
        resolve({
          ok: message['ok'] === true,
          // The hub's limiter's "not before", at most an hour (anything else is ignored).
          ...(typeof wait === 'number' && Number.isFinite(wait) && wait > 0
            ? { retryAfterMs: Math.min(wait, HUB_RETRY_AFTER_MAX_MS) }
            : {}),
        });
        return;
      }
      default:
        return;
    }
  };
  env.self.addEventListener('message', onMessage);
  // Ask for the hub's theme, business view and fullscreen once: it answers `cuck-hub:theme { theme }`,
  // `cuck-hub:business { slug }` and `cuck-hub:fullscreen { on, available }`, and again whenever one changes. (This
  // module loads after the frame's `load`, so what the page said then may have been sent before anyone listened.)
  post({ type: HUB_MESSAGE.theme });
  post({ type: HUB_MESSAGE.business });
  post({ type: HUB_MESSAGE.fullscreen });
  const businessWaitMs = env.businessWaitMs ?? HUB_BUSINESS_WAIT_MS;

  const refreshOnce = (manual: boolean): Promise<HubRefreshAnswer> => {
    if (env.parent === null) return Promise.resolve({ ok: false });
    counter += 1;
    const id = `${String(Date.now())}-${String(counter)}`;
    return new Promise<HubRefreshAnswer>((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve({ ok: false });
      }, timeoutMs);
      pending.set(id, (answer) => {
        clearTimeout(timer);
        resolve(answer);
      });
      post({ type: HUB_MESSAGE.refreshSession, id, ...(manual ? { manual: true } : {}) });
    });
  };
  const refresher = createHubRefreshGovernor({
    ask: refreshOnce,
    shared: env.refreshShared ?? unsharedRefresh(),
    csrf: env.csrf ?? (() => null),
    now,
    ...(env.random === undefined ? {} : { random: env.random }),
  });

  const unavailable: HubPreviewDoor = { ok: false, reason: 'unavailable' };
  const doorWaitMs = env.fetchDoor === undefined ? timeoutMs : Math.min(timeoutMs, HUB_PREVIEW_DOOR_WAIT_MS);
  // The route's own answer (a door, or why not), read as the hub page's is; anything else is no door.
  const askDoorDirectly = (fetchDoor: () => Promise<unknown>): Promise<HubPreviewDoor> =>
    fetchDoor().then(
      (body) =>
        typeof body === 'object' && body !== null
          ? (parsePreviewDoor(body as Readonly<Record<string, unknown>>, now()) ?? unavailable)
          : unavailable,
      () => unavailable,
    );
  const askDoorOfPage = (): Promise<HubPreviewDoor> => {
    if (env.parent === null) return Promise.resolve(unavailable);
    counter += 1;
    const id = `door-${String(Date.now())}-${String(counter)}`;
    return new Promise<HubPreviewDoor>((resolve) => {
      // A plugin page from before 2.10 never answers: no door, said as `unavailable`.
      const timer = setTimeout(() => {
        doorsPending.delete(id);
        resolve(unavailable);
      }, doorWaitMs);
      doorsPending.set(id, (answer) => {
        clearTimeout(timer);
        resolve(answer);
      });
      post({ type: HUB_MESSAGE.previewDoor, id });
    });
  };
  // The hub's page first; when it gives no door ("unavailable", or no answer in time), the route asked directly. A
  // page that says why (needs-update, not-permitted) is believed.
  const askDoor = (): Promise<HubPreviewDoor> => {
    const fetchDoor = env.fetchDoor;
    return askDoorOfPage().then((got) =>
      got.ok || got.reason !== 'unavailable' || fetchDoor === undefined ? got : askDoorDirectly(fetchDoor),
    );
  };

  const hubFullscreen: PlatformHubFullscreen = {
    state: () => fullscreen,
    subscribe: (listener) => {
      fullscreenListeners.add(listener);
      return () => {
        fullscreenListeners.delete(listener);
      };
    },
    set: (on) => {
      post({ type: HUB_MESSAGE.fullscreen, on });
    },
    offerToggle: () => {
      toggles += 1;
      tellToggle(true);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        toggles -= 1;
        if (toggles > 0 || !toldOffered) return;
        if (toggleGone !== undefined) clearTimeout(toggleGone);
        toggleGone = setTimeout(() => {
          toggleGone = undefined;
          if (toggles === 0) tellToggle(false);
        }, toggleGraceMs);
      };
    },
  };

  return {
    title: (title) => {
      post({ type: HUB_MESSAGE.title, title });
    },
    path: (path) => {
      post({ type: HUB_MESSAGE.path, path });
    },
    openExternal: (url) => {
      post({ type: HUB_MESSAGE.openExternal, url });
    },
    toast: (notification) => {
      post({
        type: HUB_MESSAGE.toast,
        title: notification.title,
        ...(notification.body === undefined ? {} : { body: notification.body }),
        ...(notification.tag === undefined ? {} : { tag: notification.tag }),
      });
    },
    refreshSession: (options) => refresher.refresh(options),
    theme: () => theme,
    onTheme: (listener) => {
      themeListeners.add(listener);
      return () => {
        themeListeners.delete(listener);
      };
    },
    onPath: (listener) => {
      pathListeners.add(listener);
      return () => {
        pathListeners.delete(listener);
      };
    },
    business: () => business,
    businessReady: () =>
      env.parent === null
        ? Promise.resolve()
        : Promise.race([
            businessSaidOnce,
            new Promise<void>((resolve) => {
              setTimeout(resolve, businessWaitMs);
            }),
          ]),
    onBusiness: (listener) => {
      businessListeners.add(listener);
      return () => {
        businessListeners.delete(listener);
      };
    },
    pageLink: (path) => {
      const page = env.parentPage() ?? env.framePage();
      return `${page}?${new URLSearchParams({ [HUB_AT_PARAM]: path }).toString()}`;
    },
    previewDoor: () => {
      // One door at a time, kept while it has a while left; a refusal is asked again next time.
      if (door !== undefined && now() < door.keepUntil()) return door.answer;
      let keepUntil = Number.POSITIVE_INFINITY;
      const answer = askDoor().then((got) => {
        keepUntil = got.ok ? got.expiresAt - HUB_PREVIEW_DOOR_MARGIN_MS : Number.NEGATIVE_INFINITY;
        return got;
      });
      door = { answer, keepUntil: () => keepUntil };
      return answer;
    },
    fullscreen: hubFullscreen,
    escape: () => {
      if (fullscreen?.on !== true) return false;
      post({ type: HUB_MESSAGE.fullscreen, on: false });
      return true;
    },
    leaving: () => {
      tellToggle(false);
    },
    dispose: () => {
      env.self.removeEventListener('message', onMessage);
      if (toggleGone !== undefined) clearTimeout(toggleGone);
      fullscreenListeners.clear();
      for (const resolve of pending.values()) resolve({ ok: false });
      pending.clear();
      for (const resolve of doorsPending.values()) resolve({ ok: false, reason: 'unavailable' });
      doorsPending.clear();
      businessListeners.clear();
    },
  };
}

/** The hub's CSRF token from its `csrf_token` cookie (not HttpOnly, so the page may read it), or null. */
export function readHubCsrfToken(cookie: string): string | null {
  for (const part of cookie.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name !== HUB.csrf.cookie) continue;
    const value = decodeURIComponent(rest.join('='));
    return HUB_CSRF_TOKEN.test(value) ? value : null;
  }
  return null;
}

/** Calls `onTitle` with the document's title now and whenever it changes (the shell and the print view set it). */
export function watchTitle(doc: Document, onTitle: (title: string) => void): () => void {
  let last: string | null = null;
  const report = (): void => {
    if (doc.title === last) return;
    last = doc.title;
    onTitle(doc.title);
  };
  report();
  const observer = new MutationObserver(report);
  observer.observe(doc.head, { childList: true, subtree: true, characterData: true });
  return () => {
    observer.disconnect();
  };
}

function browserEnvironment(): HubBridgeEnvironment {
  const framed = window.parent !== window;
  return {
    self: window,
    parent: framed ? window.parent : null,
    origin: window.location.origin,
    parentPage: () => {
      if (!framed) return null;
      try {
        // Same origin (the frame door serves the frame on the hub's own origin), so the hub's URL is readable.
        const page = window.parent.location;
        return page.origin === window.location.origin ? `${page.origin}${page.pathname}` : null;
      } catch {
        return null;
      }
    },
    framePage: () => `${window.location.origin}${window.location.pathname}`,
    refreshShared: browserRefreshShared(window, STORAGE_KEYS.hubSessionRefresh),
    csrf: () => readHubCsrfToken(document.cookie),
    fetchDoor: async () => {
      const res = await fetch(`${HUB.apiBase}/preview-door`, {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { accept: 'application/json' },
      });
      if (res.ok) return (await res.json()) as unknown;
      return res.status === 403 ? { refusal: 'not-permitted' } : null;
    },
  };
}

/** Hub toasts standing in for system notifications: always allowed (the hub's own page shows them). */
function hubNotifications(bridge: HubBridge): PlatformNotifications {
  const granted: NotificationPermissionState = 'granted';
  return {
    permission: () => granted,
    requestPermission: () => Promise.resolve(granted),
    show: (notification) => {
      bridge.toast(notification);
      return true;
    },
  };
}

/** A dialog or a menu is open: an Esc pressed now is theirs (whichever one it closes is gone after it). */
const POPUP_OPEN = '[aria-modal="true"], dialog[open], [role="menu"]';

/**
 * Calls `onFree` for an Esc that nothing in the app took: no dialog or menu open when it was pressed, not composing
 * text, and not `defaultPrevented` once its whole dispatch is over (every handler that takes Esc prevents its default:
 * the popups' dismiss, the shortcut registry). Heard in the CAPTURE phase and decided on the next task, because some
 * handlers also stop its propagation, so a bubbling listener would never hear it. The same rule as the hub's own Esc
 * (AutoHUB `useShellFullscreen`), which never hears a key pressed in this frame. Answers the unsubscribe.
 */
export function watchFreeEscape(
  win: Pick<Window, 'addEventListener' | 'removeEventListener'>,
  doc: Pick<Document, 'querySelector'>,
  onFree: () => void,
): () => void {
  const listener = (event: Event): void => {
    const key = event as KeyboardEvent;
    if (key.key !== 'Escape' || key.isComposing || doc.querySelector(POPUP_OPEN) !== null) return;
    setTimeout(() => {
      if (!key.defaultPrevented) onFree();
    }, 0);
  };
  win.addEventListener('keydown', listener, true);
  return () => {
    win.removeEventListener('keydown', listener, true);
  };
}

export function createHubPlatform(env: HubBridgeEnvironment = browserEnvironment()): Platform {
  const base = createWebPlatform();
  const bridge = createHubBridge(env);
  watchTitle(document, (title) => {
    bridge.title(title);
  });
  watchFreeEscape(window, document, () => {
    bridge.escape();
  });
  window.addEventListener('pagehide', () => {
    bridge.leaving();
  });
  const hub: PlatformHub = {
    apiBase: HUB.apiBase,
    csrfToken: () => readHubCsrfToken(document.cookie),
    refreshSession: (options) => bridge.refreshSession(options),
    pageLink: (path) => bridge.pageLink(path),
    postPath: (path) => {
      bridge.path(path);
    },
    onPath: (listener) => bridge.onPath(listener),
    business: () => bridge.business(),
    businessReady: () => bridge.businessReady(),
    onBusiness: (listener) => bridge.onBusiness(listener),
    previewDoor: () => bridge.previewDoor(),
    fullscreen: bridge.fullscreen,
  };
  // The LAN page's password change never applies here (its marker is not in this document).
  const { lanPage: _lanPage, ...web } = base;
  return {
    ...web,
    openExternal(url) {
      const allowed = toAllowedExternalUrl(url);
      if (allowed === null) {
        base.log('warn', 'external.refused');
        return Promise.resolve(false);
      }
      bridge.openExternal(allowed);
      return Promise.resolve(true);
    },
    // The hub's theme is this app's system theme; until it answers, the browser's.
    systemTheme: () => bridge.theme() ?? base.systemTheme(),
    subscribeSystemTheme: (listener) => {
      const offHub = bridge.onTheme(listener);
      const offBrowser = base.subscribeSystemTheme((theme) => {
        if (bridge.theme() === null) listener(theme);
      });
      return () => {
        offHub();
        offBrowser();
      };
    },
    notifications: hubNotifications(bridge),
    hub,
  };
}
