/**
 * Runtime/app configuration that is NOT branding (branding lives in brand/brand.config.ts).
 * Environment-neutral: imported by the app, the workers, Vite, and scripts.
 */

/** Which backend the ApiClient talks to. The skeleton ships with the mock backend only. */
export type ApiMode = 'mock' | 'http';

/**
 * The backend of PRODUCTION builds (web, Tauri). Dev surfaces (the dev server, the e2e build, Vitest) always use
 * the mock, which the gallery, `?mock=` and the test suites need; a build-time `VITE_API_MODE` overrides both.
 * The rule is `resolveApiMode` below; vite.config.ts applies it per build (`__API_MODE__`).
 */
export const API_MODE: ApiMode = 'mock';

/** Env var (shell or .env file) that picks the backend for one build: `VITE_API_MODE=http pnpm dev`. */
export const API_MODE_ENV = 'VITE_API_MODE';

/**
 * The backend a build uses: `override` (VITE_API_MODE) when set; else the mock for dev surfaces; else http for a
 * desktop build with local mode on (its backend is the app's own engine, src/app/local-engine.ts); else `configured`
 * (API_MODE). Throws on an override that is not a mode, so a typo fails the build instead of shipping the mock.
 * The hub build (config/hub.ts) is always http: its backend is the person's own app through the hub's relay, and an
 * override asking for the mock throws rather than shipping a hub page with no backend.
 */
export function resolveApiMode(
  configured: ApiMode,
  build: {
    readonly devSurfaces: boolean;
    readonly override?: string | undefined;
    /** A desktop (Tauri) production build with `CAPABILITIES.code.localMode` on. */
    readonly localEngine?: boolean;
    /** The hub build (`vite build --mode hub`). */
    readonly hub?: boolean;
  },
): ApiMode {
  const { devSurfaces, override, localEngine = false, hub = false } = build;
  if (hub) {
    if (override === 'mock') throw new Error(`${API_MODE_ENV}=mock cannot build the hub page: it is always http`);
    return 'http';
  }
  if (override !== undefined && override !== '') {
    if (override !== 'mock' && override !== 'http') {
      throw new Error(`${API_MODE_ENV} must be 'mock' or 'http', got '${override}'`);
    }
    return override;
  }
  if (devSurfaces) return 'mock';
  return localEngine ? 'http' : configured;
}

/** Base URL for the HttpBackend (unused while API_MODE === 'mock'). */
export const API_BASE_URL = 'https://api.example.com';

/**
 * Origins the app may contact (CSP connect-src allowlist). Empty while mocked.
 * Add the real API origin here when switching API_MODE to 'http'.
 */
export const API_ORIGINS: readonly string[] = [];

/**
 * Prefetching (src/app/prefetch; recipe: docs/recipes/make-a-tab-load-instantly.md). Both skip a connection that
 * asked to save data (`navigator.connection.saveData`), and nothing is ever prefetched for the page on screen.
 *  - `intent`: when the pointer rests on an in-app link (a nav item, a Link) for `hoverDelayMs`, or it gets
 *    keyboard focus, a touch or a press, its route's code starts loading and its feature's `prefetch` warms the
 *    page's primary query — at most once per staleness window (the query client's `staleTime`).
 *  - `idleChunks`: once the first page has loaded and the main thread is idle, the CODE (never data) of this many
 *    highest-`navPriority` tabs, unless the connection is 2G. 0 turns it off.
 */
export const PREFETCH = {
  intent: true as boolean,
  hoverDelayMs: 80,
  idleChunks: 3,
} as const;

/**
 * The user-content origin code apps run on (capability `apps.code`): a SEPARATE origin (another registrable domain,
 * e.g. `https://usercontent.example-apps.com`, never a subdomain sharing cookies with the app) that serves the
 * sandbox runtime page `APPS_RUNTIME_PATH` with its own strict CSP (docs/recipes/connect-app-hosting.md). The app's
 * CSP then allows framing exactly this origin. `null` (the default): no user-content origin; the dev server and the
 * tests run code apps in a sandboxed `srcdoc` frame instead (an opaque origin), which a CSP-enforcing build cannot run
 * (a `srcdoc` document inherits the app's CSP), so production code apps need this set.
 */
export const APPS_ORIGIN: string | null = null;

/** The sandbox runtime page on APPS_ORIGIN (packages/ui/src/Apps/sandbox: what it must do). */
export const APPS_RUNTIME_PATH = '/runtime.html';

/** URL schemes that may be opened externally (system browser / mail client). Shared with Rust. */
export const EXTERNAL_URL_SCHEMES = ['https:', 'http:', 'mailto:'] as const;

/** mailto: parameters kept when opening externally; everything else (cc, bcc, attach, …) is dropped. */
export const MAILTO_ALLOWED_PARAMS = ['subject', 'body'] as const;

/**
 * Web push (capability `reach.webPush`; docs/recipes/push-and-deep-links.md): the VAPID PUBLIC key of
 * the backend's key pair (base64url, the uncompressed P-256 point, 87 characters). The private key stays on the
 * backend. Empty: push is unavailable (the soft ask is never offered), whatever the switch says.
 */
export const PUSH = {
  vapidPublicKey: '' as string,
} as const;

/**
 * Deep links (capability `reach.deepLinks`; docs/recipes/push-and-deep-links.md).
 *  - `webOrigins`: the public origins of the web app (`https://app.example.com`). A link on one of them
 *    (`https://app.example.com/l/conversation/c-1`) is the app's own: the desktop app opens it in place, and they
 *    are the domains of the universal / app links. The first is what "Copy link" uses where the app has no web
 *    origin of its own (the desktop app); empty: the desktop app copies `<brand-slug>://` links.
 *  - `appleTeamIds`: the Apple developer team ids of the iOS app (`ABCDE12345`), for
 *    `/.well-known/apple-app-site-association`; empty: none is published.
 *  - `androidCertFingerprints`: the SHA-256 fingerprints of the Android app's signing certificates (`AB:CD:…`), for
 *    `/.well-known/assetlinks.json`; empty: none is published.
 * The app ids are the brand's `app.identifier` (brand/brand.config.ts).
 */
export const DEEP_LINKS = {
  webOrigins: [] as readonly string[],
  appleTeamIds: [] as readonly string[],
  androidCertFingerprints: [] as readonly string[],
} as const;
