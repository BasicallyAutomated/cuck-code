/**
 * Each build's switches (config/build-capabilities.ts, what vite.config.ts folds in): with self-update off in the
 * config (as shipped), it is on in the desktop production build only, and off on the web, in the hub, the e2e build
 * and a phone's build; the config itself is never changed. The switches are pinned here, never read as shipped.
 */
import { describe, expect, it } from 'vitest';
import {
  capabilitiesForBuild,
  DESKTOP_CAPABILITIES_ON,
  desktopCapabilities,
  isDesktopBuild,
} from './build-capabilities.ts';
import { CAPABILITIES } from './capabilities.ts';
import { HUB_MODE } from './hub.ts';

const withAutoUpdate = (autoUpdate: boolean) => ({
  ...CAPABILITIES,
  lifecycle: { ...CAPABILITIES.lifecycle, autoUpdate },
});
const OFF = withAutoUpdate(false);

const autoUpdate = (mode: string, tauriPlatform?: string): boolean =>
  capabilitiesForBuild(OFF, { mode, tauriPlatform }).lifecycle.autoUpdate;

describe('capabilitiesForBuild', () => {
  it('turns self-update on for the desktop production build, on every desktop OS', () => {
    expect(autoUpdate('tauri')).toBe(true);
    for (const platform of ['linux', 'windows', 'darwin']) expect(autoUpdate('tauri', platform)).toBe(true);
  });

  it('leaves it off on the web, in the hub, the e2e build, a phone and any other mode', () => {
    expect(autoUpdate('web')).toBe(false);
    expect(autoUpdate(HUB_MODE)).toBe(false);
    expect(autoUpdate(HUB_MODE, 'linux')).toBe(false);
    expect(autoUpdate('e2e', 'linux')).toBe(false);
    expect(autoUpdate('tauri', 'android')).toBe(false);
    expect(autoUpdate('tauri', 'ios')).toBe(false);
    expect(autoUpdate('production')).toBe(false);
    expect(isDesktopBuild({ mode: 'test' })).toBe(false);
  });

  it('the hub build switches its own off even when the config turns self-update on', () => {
    const hub = capabilitiesForBuild(withAutoUpdate(true), { mode: HUB_MODE });
    expect(hub.lifecycle.autoUpdate).toBe(false);
    expect(hub.offline.shellCache).toBe(false);
    expect(capabilitiesForBuild(withAutoUpdate(true), { mode: 'web' }).lifecycle.autoUpdate).toBe(true);
  });

  it('switches on a copy, every other switch as it was', () => {
    const desktop = desktopCapabilities(OFF);
    expect(desktop).not.toBe(OFF);
    expect(OFF.lifecycle.autoUpdate).toBe(false);
    expect({ ...desktop, lifecycle: OFF.lifecycle }).toEqual(OFF);
    expect({ ...desktop.lifecycle, autoUpdate: false }).toEqual(OFF.lifecycle);
    expect(DESKTOP_CAPABILITIES_ON).toEqual(['lifecycle.autoUpdate']);
    expect(() => desktopCapabilities({ lifecycle: {} })).toThrow(/no capability lifecycle\.autoUpdate/);
  });
});
