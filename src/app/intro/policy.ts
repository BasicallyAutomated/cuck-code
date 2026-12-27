/**
 * Whether the app's intro plays on this start (capability `mascot.intro`), decided once from where the app starts
 * and what this device or launch has seen. Pure: the caller reads the URL, the storage and the switches.
 */

/** `?intro` in dev and e2e builds: play the intro on this start whatever was seen (it never plays there otherwise). */
export const INTRO_PARAM = 'intro';

export type IntroMode = 'first-launch' | 'every-launch' | 'off';

export interface IntroStart {
  readonly mode: IntroMode;
  /** `mascot.introOnDeepLinks`. */
  readonly onDeepLinks: boolean;
  /** The start URL's path and query. */
  readonly pathname: string;
  readonly search: string;
  /** The home tab's path (paths.home()). */
  readonly homePath: string;
  /** Seen on this device (first-launch) or in this launch (every-launch). */
  readonly seen: boolean;
  /** Dev and e2e builds (`__DEV_SURFACES__`): only `?intro` plays it. */
  readonly devSurfaces: boolean;
}

/**
 * A deep link: the app starts on something other than the home tab — another path, or a query (an open dialog,
 * a filter) other than `?intro`. Such a start needs its content at once.
 */
export function isDeepLink(pathname: string, search: string, homePath: string): boolean {
  const path = pathname.replace(/\/+$/, '') || '/';
  const home = homePath.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search);
  params.delete(INTRO_PARAM);
  return (path !== '/' && path !== home) || params.size > 0;
}

export function shouldPlayIntro(start: IntroStart): boolean {
  if (start.mode === 'off') return false;
  if (start.devSurfaces) return new URLSearchParams(start.search).has(INTRO_PARAM);
  if (start.seen) return false;
  return start.onDeepLinks || !isDeepLink(start.pathname, start.search, start.homePath);
}
