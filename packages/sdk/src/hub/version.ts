/**
 * The hub API's version rule, used by both sides of the handshake (ledger P.1): the server refuses a plugin it is
 * not compatible with at pairing and at every handshake, and the plugin can ask the same question before it calls.
 *
 *  - The API version is `<major>.<minor>`. A different major is incompatible either way.
 *  - A plugin speaking a NEWER minor than the server needs routes the server does not have: refused.
 *  - An older minor is fine (minors only add).
 *  - The plugin's own release must be at least the server's `minPluginVersion` (a release with a known fault).
 */
import type { HubApiVersionString } from './wire.ts';

/**
 * The hub API this package speaks. Bump the minor for additions, the major for a break.
 *
 *   1.0  pairing, handshake, business mapping, person lookup, the outbox
 *   1.1  the workspace bridge (`delegate`) and cancelling a pairing (`cancel`)
 */
export const HUB_API_VERSION: HubApiVersionString = '1.1';

/** The minor each addition arrived in: a plugin may call it only on a server whose API has it (`hubSupports`). */
export const HUB_FEATURES = { workspaceBridge: 1, cancelPairing: 1 } as const;
export type HubFeature = keyof typeof HUB_FEATURES;

/** The oldest plugin release the server accepts. */
export const MIN_PLUGIN_VERSION = '0.1.0';

export type HubIncompatibility = 'malformed' | 'major' | 'newer-minor' | 'plugin-too-old';

export type HubCompatibility = { readonly ok: true } | { readonly ok: false; readonly reason: HubIncompatibility };

const API = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/;
const SEMVER = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(?:-[0-9A-Za-z.-]{1,40})?$/;

function apiParts(value: string): readonly [number, number] | null {
  const match = API.exec(value);
  return match === null ? null : [Number(match[1]), Number(match[2])];
}

function semverParts(value: string): readonly [number, number, number] | null {
  const match = SEMVER.exec(value);
  return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** -1, 0 or 1 by release number (a pre-release counts as its release: the minimum is about the fault). */
export function compareReleases(a: readonly number[], b: readonly number[]): number {
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const left = a[index] ?? 0;
    const right = b[index] ?? 0;
    if (left !== right) return left < right ? -1 : 1;
  }
  return 0;
}

/**
 * Whether a server answering `serverApiVersion` (its handshake) has `feature`. A plugin built for 1.1 still talks to
 * a 1.0 server (an older server minor is compatible), but must not call what that server does not have.
 */
export function hubSupports(serverApiVersion: string, feature: HubFeature): boolean {
  const server = apiParts(serverApiVersion);
  const own = apiParts(HUB_API_VERSION);
  if (server === null || server[0] !== own?.[0]) return false;
  return server[1] >= HUB_FEATURES[feature];
}

/** Whether a plugin (its release and API version) may talk to a server of `serverApi` / `minPlugin`. */
export function hubCompatibility(
  plugin: { readonly version: string; readonly apiVersion: string },
  server: { readonly apiVersion: string; readonly minPluginVersion: string } = {
    apiVersion: HUB_API_VERSION,
    minPluginVersion: MIN_PLUGIN_VERSION,
  },
): HubCompatibility {
  const pluginApi = apiParts(plugin.apiVersion);
  const serverApi = apiParts(server.apiVersion);
  const release = semverParts(plugin.version);
  const minimum = semverParts(server.minPluginVersion);
  if (pluginApi === null || serverApi === null || release === null || minimum === null) {
    return { ok: false, reason: 'malformed' };
  }
  if (pluginApi[0] !== serverApi[0]) return { ok: false, reason: 'major' };
  if (pluginApi[1] > serverApi[1]) return { ok: false, reason: 'newer-minor' };
  if (compareReleases(release, minimum) < 0) return { ok: false, reason: 'plugin-too-old' };
  return { ok: true };
}
