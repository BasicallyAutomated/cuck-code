/**
 * The hub build (`vite build --mode hub` → dist/hub; docs/architecture/hub-build.md): this web app, served by the
 * AutoHUB cuck plugin as a same-origin frame of the hub's own page, its API relayed to the person's own app over the
 * link (capability `hostedUi`, link 2.8). One place for every fixed name the hub and the app agree on: the plugin's
 * frame door serves the build at `frameBase`, the app calls `apiBase` + `/v1/…`, and the build's `index.html` carries
 * the marker `<meta name="cuck-hosted-by-hub" content="<apiBase>">` (static: written by the build, never by a server).
 *
 * Environment-neutral like config/app.config.ts: Vite, the app and its workers import it. Whether THIS bundle is the
 * hub build is the build-time constant `__HUB_BUILD__` (vite.config.ts); `hubBuild()` reads it where that constant
 * may be absent (Node, the config's own tests).
 */

import { APP_LINK_API_VERSION } from '../packages/sdk/src/hub/app-link/version.ts';

declare global {
  /**
   * True only in the hub build (vite.config.ts `define`, every bundle and worker of it); false in every other build
   * and in Vitest; absent where nothing defines it (Node running a config file). Read it as `__HUB_BUILD__ === true`
   * in app code, so the minifier drops hub-only branches from every other build.
   */
  const __HUB_BUILD__: boolean | undefined;
}

/** Vite's mode name: `vite build --mode hub`. */
export const HUB_MODE = 'hub' as const;

export const HUB = {
  /** Where the plugin's frame door serves the build (`GET /api/plugin-frames/:pluginId/:frame/*`): Vite's `base`. */
  frameBase: '/api/plugin-frames/cuck/app/',
  /** The relay the app's API worker calls (`<apiBase>/v1/…`; the realtime socket `<apiBase>/v1/realtime`). */
  apiBase: '/api/plugins/cuck/ui',
  /**
   * Where the plugin serves this app's previews (hub API 2.10, `hostedPreviews`): `<previewBase><door>` then a
   * preview's capability path (`/pf/…`, `/pv/…`, `/p/…`), under the hub's sandbox policy. The door comes from the hub's
   * page (`cuck-hub:preview-door`, src/platform/hub.ts).
   */
  previewBase: '/api/plugins/cuck/ui/preview/',
  /** `<meta name=…>` in the build's index.html; its `content` is `apiBase`. */
  marker: 'cuck-hosted-by-hub',
  /** The build's output directory (the plugin vendors it into `web/frames/app/`). */
  outDir: 'dist/hub',
  /**
   * The prefix of every device-local storage key in this build (config/storage-keys.ts): the frame shares the hub's
   * origin, and with it its storage, with AutoHUB and every other page there.
   */
  storagePrefix: 'cuck.hub.v1.',
  /** The link capability both sides must agree before the hub opens a page tunnel. */
  linkCapability: 'hostedUi',
  /**
   * The link version this bundle needs (`ui-compat.json` › `minLinkVersion`): the SDK's own version, so a bump of the
   * link is a bump of what the hosted UI asks for (page tunnels arrived in 2.8).
   */
  minLinkVersion: APP_LINK_API_VERSION,
  /** The hub's double-submit CSRF pair: the cookie the page reads, the header every request carries. */
  csrf: { cookie: 'csrf_token', header: 'x-csrf-token' },
  /**
   * The hub's business view: the header every request carries when the hub page is in one (AutoHUB's
   * `REQUEST_BUSINESS_HEADER`, packages/shared/src/constants/request-business.ts). The hub checks it, never trusts
   * it: a business the person may not enter is refused. Absent, the hub answers from the sign-in's own business.
   */
  business: { header: 'x-autohub-business' },
  /** Files the build writes next to index.html for the plugin (frame door, vendor script). */
  files: { csp: 'csp.json', compat: 'ui-compat.json' },
} as const;

/** A hub CSRF token: the hub's `randomBytes(32).toString('hex')` (apps/server/src/plugins/csrf.ts). */
export const HUB_CSRF_TOKEN = /^[0-9a-f]{64}$/;

/**
 * A business the hub page may name: its id or URL slug (AutoHUB's `parseRequestedBusiness`: `[A-Za-z0-9_-]`, ≤ 128).
 */
export const HUB_BUSINESS = /^[A-Za-z0-9_-]{1,128}$/;

/** Whether this bundle is the hub build (false in Node, tests and every other build). */
export function hubBuild(): boolean {
  return typeof __HUB_BUILD__ !== 'undefined' && __HUB_BUILD__;
}

/** What `ui-compat.json` says: the engine and link this bundle needs, so the plugin can say "update" first. */
export interface HubUiCompat {
  readonly ui: string;
  readonly build: string;
  readonly minEngineVersion: string;
  readonly minLinkVersion: string;
  readonly capability: string;
  readonly frameBase: string;
  readonly apiBase: string;
}

/**
 * The compat record for a bundle at `version` (package.json), built from `build` (the commit). The UI speaks the
 * contract of the commit it was built from, so its engine must be at least that version.
 */
export function hubUiCompat(version: string, build: string): HubUiCompat {
  return {
    ui: version,
    build,
    minEngineVersion: version,
    minLinkVersion: HUB.minLinkVersion,
    capability: HUB.linkCapability,
    frameBase: HUB.frameBase,
    apiBase: HUB.apiBase,
  };
}

/**
 * Switches the hub build turns OFF whatever config/capabilities.ts says (`group.key`), each for a reason that holds
 * only inside the hub's page:
 *  - `offline.shellCache`, `reach.shareTarget`: a service worker at the frame's path would claim part of the hub's
 *    origin, and the app's own unregister step would take the hub's `/sw.js` and caches with it;
 *  - `lifecycle.autoUpdate`: the bundle updates with the plugin, never by itself.
 * The rest of what the hub build leaves out is decided by the platform (src/platform/hub.ts): no LAN page password
 * (its marker is never in the document), no server switching (no `Platform.localEngine`), no previews (phase 1).
 */
export const HUB_CAPABILITIES_OFF = ['offline.shellCache', 'reach.shareTarget', 'lifecycle.autoUpdate'] as const;

type CapabilityGroups = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

/** `capabilities` with `HUB_CAPABILITIES_OFF` switched off (a copy; the input is not changed). */
export function hubCapabilities<T extends CapabilityGroups>(capabilities: T): T {
  const copy: Record<string, Record<string, unknown>> = {};
  for (const [group, values] of Object.entries(capabilities)) copy[group] = { ...values };
  for (const path of HUB_CAPABILITIES_OFF) {
    const [group, key] = path.split('.') as [string, string];
    const values = copy[group];
    if (values === undefined || !(key in values)) throw new Error(`config/hub.ts: no capability ${path}`);
    values[key] = false;
  }
  return copy as T;
}
