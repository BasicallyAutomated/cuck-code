/**
 * OS / form-factor / pointer detection for the platform adapters (web and Tauri alike: inside Tauri the
 * webview reports the host OS the same way).
 *
 * Deliberately avoids `navigator.userAgentData` (Chromium-only; lint-banned). Sources, in order:
 * `navigator.userAgent` for Android (whose `platform` reads like desktop Linux), `navigator.platform` for
 * everything else with the UA as a fallback, `maxTouchPoints` for iPadOS (which presents a desktop-Mac UA
 * and platform `MacIntel` by default), and `matchMedia('(pointer: fine)')` for the primary pointer.
 */
import type { FormFactor, OsName } from './platform-types.ts';

export interface PlatformProbe {
  /** `navigator.platform` ('' when unavailable). */
  readonly platform: string;
  readonly userAgent: string;
  readonly maxTouchPoints: number;
  /** `matchMedia('(pointer: fine)').matches`, or undefined when matchMedia is unavailable. */
  readonly finePointer: boolean | undefined;
}

export interface DetectedPlatform {
  readonly os: OsName;
  readonly formFactor: FormFactor;
  /** Primary input is a precise pointer with hover (desktop affordances, Enter-to-send). */
  readonly finePointer: boolean;
  /** Primary shortcut modifier: Command on Apple platforms, Control elsewhere. */
  readonly modKey: 'meta' | 'ctrl';
}

/** Structural view of the navigator fields we read (keeps deprecated DOM typings out of the picture). */
interface NavigatorView {
  readonly platform?: string;
  readonly userAgent?: string;
  readonly maxTouchPoints?: number;
}

interface ProbeGlobals {
  readonly navigator?: NavigatorView;
  readonly matchMedia?: (query: string) => { readonly matches: boolean };
}

/** Reads the live environment; never throws (returns empty values where APIs are missing). */
export function readPlatformProbe(): PlatformProbe {
  const globals = globalThis as unknown as ProbeGlobals;
  const nav = globals.navigator;
  let finePointer: boolean | undefined;
  try {
    finePointer = typeof globals.matchMedia === 'function' ? globals.matchMedia('(pointer: fine)').matches : undefined;
  } catch {
    finePointer = undefined;
  }
  return {
    platform: nav?.platform ?? '',
    userAgent: nav?.userAgent ?? '',
    maxTouchPoints: nav?.maxTouchPoints ?? 0,
    finePointer,
  };
}

export function isApplePlatform(os: OsName): boolean {
  return os === 'macos' || os === 'ios';
}

export function detectOs(probe: PlatformProbe): OsName {
  const { platform, userAgent } = probe;
  if (/Android/i.test(userAgent)) return 'android';
  if (/^(iPhone|iPad|iPod)/.test(platform) || /\b(iPhone|iPad|iPod)\b/.test(userAgent)) return 'ios';
  const macPlatform = platform === '' ? /Macintosh|Mac OS X/.test(userAgent) : platform.startsWith('Mac');
  // iPadOS 13+ requests desktop sites by default: Mac platform + UA, but a multi-touch screen. No Mac
  // has a touch screen, so more than one touch point means iPad.
  if (macPlatform) return probe.maxTouchPoints > 1 ? 'ios' : 'macos';
  if (platform.startsWith('Win') || (platform === '' && userAgent.includes('Windows'))) return 'windows';
  if (/Linux|X11|BSD|CrOS/.test(platform) || (platform === '' && /Linux|X11|BSD|CrOS/.test(userAgent))) return 'linux';
  return 'unknown';
}

export function detectPlatform(probe: PlatformProbe = readPlatformProbe()): DetectedPlatform {
  const os = detectOs(probe);
  const formFactor: FormFactor = os === 'ios' || os === 'android' ? 'mobile' : 'desktop';
  return {
    os,
    formFactor,
    finePointer: probe.finePointer ?? formFactor === 'desktop',
    modKey: isApplePlatform(os) ? 'meta' : 'ctrl',
  };
}
