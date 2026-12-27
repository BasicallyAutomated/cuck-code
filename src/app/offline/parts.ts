/**
 * Which parts of the app's service worker this page load wants (src/platform/service-worker/parts.ts): each part's
 * capability switch, or, in dev/e2e builds, its URL param for one page load (tests): `?shellCache`,
 * `?shareTarget`. Read here only, so a switched-off part folds away.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { SwPart } from '../../platform/service-worker/parts.ts';

/** Dev/e2e builds: `?shellCache` turns the offline shell on for that page load. */
export const SHELL_CACHE_PARAM = 'shellCache';
/** Dev/e2e builds: `?shareTarget` turns the share target on for that page load. */
export const SHARE_TARGET_PARAM = 'shareTarget';

/** The page's query ('' outside a browser: Node tooling imports the settings sections). */
const pageSearch = (): string => (typeof window === 'undefined' ? '' : window.location.search);

const devParam = (search: string, name: string): boolean => __DEV_SURFACES__ && new URLSearchParams(search).has(name);

/** Whether this page load runs the offline shell (the switch, or the dev/e2e override). */
export function shellCacheWanted(search: string = pageSearch()): boolean {
  return CAPABILITIES.offline.shellCache || devParam(search, SHELL_CACHE_PARAM);
}

/** Whether this page load accepts shares (the switch, or the dev/e2e override). */
export function shareTargetWanted(search: string = pageSearch()): boolean {
  return CAPABILITIES.reach.shareTarget || devParam(search, SHARE_TARGET_PARAM);
}

/** The worker parts this page load wants (none: the worker is removed). */
export function wantedParts(search: string = pageSearch()): SwPart[] {
  return [
    ...(shellCacheWanted(search) ? (['shellCache'] as const) : []),
    ...(shareTargetWanted(search) ? (['shareTarget'] as const) : []),
  ];
}
