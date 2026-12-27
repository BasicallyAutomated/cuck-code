/**
 * Content-Security-Policy — single source for both delivery paths:
 *  - Tauri: the object form written into src-tauri/tauri.conf.json by scripts/brand-sync.ts
 *    (Tauri appends hashes/nonces for bundled assets at build time; keep index.html free of inline
 *    <script>/<style> so it never adds a style nonce).
 *  - Web: HTTP response headers only (vite preview middleware, dist/web/_headers, docs nginx snippet).
 *    Never a <meta> tag: meta CSP does not apply to workers and cannot express frame-ancestors.
 *
 * Desktop `tauri dev` loads devUrl directly and applies NO CSP — CSP is only verified on built apps
 * (Playwright against the `--mode e2e` build, and the native app-ready smoke which reports violations).
 */
import { API_ORIGINS, APPS_ORIGIN } from './app.config.ts';
import { CAPABILITIES } from './capabilities.ts';

/**
 * The app records from the microphone: while voice messages (`messaging.voiceNotes`), voice mode
 * (`media.voiceMode`), a chat's voice turns (`media.sessionVoice`) or calls (`media.calls`, which need messenger mode) are on. The web's Permissions-Policy below
 * and the macOS privacy strings and entitlements brand-sync writes (scripts/lib/brand-outputs.ts) all follow it.
 */
export const USES_MICROPHONE =
  (CAPABILITIES.messaging.enabled && CAPABILITIES.messaging.voiceNotes) ||
  CAPABILITIES.media.voiceMode ||
  CAPABILITIES.media.sessionVoice ||
  (CAPABILITIES.messaging.enabled && CAPABILITIES.media.calls);

/** The camera: only while calls are on (video calls). */
export const USES_CAMERA = CAPABILITIES.messaging.enabled && CAPABILITIES.media.calls;

/** Screen capture (`getDisplayMedia`): only while calls may share a screen. */
export const USES_DISPLAY_CAPTURE = USES_CAMERA && CAPABILITIES.media.screenShare;

/** A powerful feature: allowed for the app's own origin only while it is used, off otherwise. */
const allowWhile = (feature: string, used: boolean): string => `${feature}=${used ? '(self)' : '()'}`;

/**
 * Sandboxed content is framed from the user-content origin, and only from it: `frame-src` names it when something
 * that frames it is on and an origin is configured; otherwise nothing may be framed. What frames it: code apps
 * (`apps.code`) and plugins (`plugins.runtime`).
 */
export const FRAMES_SANDBOX: boolean = CAPABILITIES.apps.code || CAPABILITIES.plugins.runtime;

/** The `frame-src` value: the user-content origin while `enabled` and configured, else nothing. */
export function codeAppsFrameSrc(enabled: boolean, origin: string | null): string {
  return enabled && origin !== null ? origin : "'none'";
}

/** A preview origin a page may frame: `http(s)://host[:port]`, nothing else (no path, no wildcard, no keyword). */
const PREVIEW_ORIGIN = /^https?:\/\/(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?$/;

/**
 * The page's `frame-src` once its server says where previews run (the LAN page's second origin, server/core/lan/
 * preview.ts): the editor's Preview tab frames the project's files there. The frame asks the page's own origin first
 * (`/pf/…`, which the page's server only REDIRECTS to the preview origin) and a CSP checks every hop, so both are named:
 * `'self'` for the hop, the preview origin for the page that runs. The code-apps origin stays when it is on.
 * Without a preview origin (or a malformed one), the build's own value.
 */
export function previewFrameSrc(base: string, previewOrigin: string | null | undefined): string {
  if (previewOrigin === null || previewOrigin === undefined || !PREVIEW_ORIGIN.test(previewOrigin)) return base;
  const sources = base === "'none'" ? [] : base.split(' ');
  return [...sources, "'self'", previewOrigin].join(' ');
}

export type CspTarget = 'tauri' | 'web';

export interface CspOptions {
  /** Where the page's server runs previews (`http(s)://host:port`): the page may frame them (`previewFrameSrc`). */
  readonly previewOrigin?: string | null;
}

export function cspDirectives(target: CspTarget, options: CspOptions = {}): Record<string, string> {
  const connect = ["'self'", ...API_ORIGINS, ...(target === 'tauri' ? ['ipc:', 'http://ipc.localhost'] : [])];
  // Desktop local mode: the webview talks to its own engine on loopback (src-tauri/src/engine.rs; the port is chosen
  // at launch, so any port). Loopback only, and only while the capability is on.
  if (target === 'tauri' && CAPABILITIES.code.localMode) connect.push('http://127.0.0.1:*');
  return {
    'default-src': "'self'",
    'script-src': "'self'",
    'worker-src': "'self'",
    'style-src': "'self'",
    'font-src': "'self'",
    'img-src': "'self' data: blob:",
    'media-src': "'self' blob:",
    'connect-src': connect.join(' '),
    'object-src': "'none'",
    'frame-src': previewFrameSrc(codeAppsFrameSrc(FRAMES_SANDBOX, APPS_ORIGIN), options.previewOrigin),
    'base-uri': "'none'",
    'form-action': "'none'",
  };
}

export function cspHeaderValue(target: CspTarget, options: CspOptions = {}): string {
  const directives: Record<string, string> = { ...cspDirectives(target, options) };
  if (target === 'web') directives['frame-ancestors'] = "'none'";
  return Object.entries(directives)
    .map(([key, value]) => `${key} ${value}`)
    .join('; ');
}

/**
 * Full security header set for the web build (applied to every path, including /assets/*.js workers). The LAN page's
 * server passes its preview origin, so the page may frame its previews (`previewFrameSrc`); a static host passes none.
 */
export function webSecurityHeaders(options: CspOptions = {}): Record<string, string> {
  return {
    'Content-Security-Policy': cspHeaderValue('web', options),
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy':
      // Only features the Chromium floor recognizes: unknown tokens log a console warning on every load.
      [
        allowWhile('camera', USES_CAMERA),
        allowWhile('microphone', USES_MICROPHONE),
        allowWhile('display-capture', USES_DISPLAY_CAPTURE),
        'geolocation=()',
        'payment=()',
        'usb=()',
        'serial=()',
        'hid=()',
        'interest-cohort=()',
      ].join(', '),
  };
}

/**
 * The hub build's policy (config/hub.ts): the web build's, served by the AutoHUB plugin's frame door as a frame of the
 * hub's own page. So `frame-ancestors 'self'` (the hub's page frames it; nothing else may), `connect-src 'self'` (the
 * relay and its socket are on the hub's origin; the app names no other) and `frame-src 'self'`: the editor's Preview
 * tab frames the preview the plugin serves on the hub's origin (`/api/plugins/cuck/ui/preview/…`, under the hub's own
 * sandbox policy). Written to `dist/hub/csp.json`; the frame door intersects it with its own ceiling, which grants
 * a frame asking for `'self'` only its own plugin's routes (`/api/plugins/<id>/`), and an older hub nothing at all, so
 * the policy is the app's, clamped by the host. Code apps stay off here (no user-content origin is named).
 */
export function hubCspDirectives(): Record<string, string> {
  return {
    ...cspDirectives('web'),
    'connect-src': "'self'",
    'frame-src': "'self'",
    'frame-ancestors': "'self'",
  };
}

/** `hubCspDirectives` as one header value, in the same order. */
export function hubCspHeaderValue(): string {
  return Object.entries(hubCspDirectives())
    .map(([key, value]) => `${key} ${value}`)
    .join('; ');
}
