/**
 * Each build's switches: config/capabilities.ts as it is, except where a build cannot or must not do something. The
 * build folds them into the app (tools/vite-plugin-capabilities); the dev servers and the tests read
 * config/capabilities.ts itself.
 *  - The hub build turns HUB_CAPABILITIES_OFF off (config/hub.ts).
 *  - The desktop production build (`vite build --mode tauri`, what `tauri build` runs for Linux, Windows and macOS)
 *    turns DESKTOP_CAPABILITIES_ON on. A phone's build (TAURI_ENV_PLATFORM android or ios, also mode `tauri`) does
 *    not: its store updates it.
 */
import { HUB_MODE, hubCapabilities } from './hub.ts';

/**
 * What only the installed desktop app does, off in config/capabilities.ts (so off on the web, in the hub, the e2e
 * build, the dev servers and the tests) and on in the desktop production build:
 *  - `lifecycle.autoUpdate`: the app updates itself from its signed feed (docs/recipes/ship-desktop-updates.md).
 */
export const DESKTOP_CAPABILITIES_ON = ['lifecycle.autoUpdate'] as const;

const MOBILE_PLATFORMS: ReadonlySet<string> = new Set(['android', 'ios']);

type CapabilityGroups = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

export interface BuildTarget {
  /** Vite's mode: `tauri`, `web`, `e2e`, the hub's, … */
  readonly mode: string;
  /** TAURI_ENV_PLATFORM, which the Tauri CLI sets for the build it runs. */
  readonly tauriPlatform?: string | undefined;
}

/** The desktop production build: mode `tauri`, not for a phone. */
export function isDesktopBuild({ mode, tauriPlatform }: BuildTarget): boolean {
  return mode === 'tauri' && !MOBILE_PLATFORMS.has(tauriPlatform ?? '');
}

/** `capabilities` with DESKTOP_CAPABILITIES_ON switched on (a copy; the input is not changed). */
export function desktopCapabilities<T extends CapabilityGroups>(capabilities: T): T {
  const copy: Record<string, Record<string, unknown>> = {};
  for (const [group, values] of Object.entries(capabilities)) copy[group] = { ...values };
  for (const path of DESKTOP_CAPABILITIES_ON) {
    const [group, key] = path.split('.') as [string, string];
    const values = copy[group];
    if (values === undefined || !(key in values)) {
      throw new Error(`config/build-capabilities.ts: no capability ${path}`);
    }
    values[key] = true;
  }
  return copy as T;
}

/** The switches a build folds in (vite.config.ts). */
export function capabilitiesForBuild<T extends CapabilityGroups>(capabilities: T, target: BuildTarget): T {
  if (target.mode === HUB_MODE) return hubCapabilities(capabilities);
  return isDesktopBuild(target) ? desktopCapabilities(capabilities) : capabilities;
}
