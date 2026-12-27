import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectOs, detectPlatform, isApplePlatform, readPlatformProbe, type PlatformProbe } from './platform-detect.ts';

const UA = {
  macSafari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15',
  macChrome:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  iPhone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1',
  iPadLegacy:
    'Mozilla/5.0 (iPad; CPU OS 12_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1 Mobile/15E148 Safari/604.1',
  android:
    'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
  windowsChrome:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  windowsWebView2:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0',
  linuxFirefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:153.0) Gecko/20100101 Firefox/153.0',
  webkitGtk: 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)',
  chromeOs:
    'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
} as const;

function probe(platform: string, userAgent: string, maxTouchPoints = 0, finePointer?: boolean): PlatformProbe {
  return { platform, userAgent, maxTouchPoints, finePointer };
}

describe('detectOs', () => {
  it.each([
    ['macOS Safari', probe('MacIntel', UA.macSafari), 'macos'],
    ['macOS Chrome', probe('MacIntel', UA.macChrome), 'macos'],
    ['iPadOS desktop-class UA (MacIntel + touch)', probe('MacIntel', UA.macSafari, 5), 'ios'],
    ['iPhone', probe('iPhone', UA.iPhone, 5), 'ios'],
    ['legacy iPad UA', probe('iPad', UA.iPadLegacy, 5), 'ios'],
    ['Android (platform reads like Linux)', probe('Linux armv8l', UA.android, 5), 'android'],
    ['Windows Chrome', probe('Win32', UA.windowsChrome), 'windows'],
    ['Windows WebView2 (Tauri)', probe('Win32', UA.windowsWebView2), 'windows'],
    ['Linux Firefox', probe('Linux x86_64', UA.linuxFirefox), 'linux'],
    ['Linux WebKitGTK (Tauri)', probe('Linux x86_64', UA.webkitGtk), 'linux'],
    ['ChromeOS', probe('Linux x86_64', UA.chromeOs), 'linux'],
    [
      'FreeBSD',
      probe('FreeBSD amd64', 'Mozilla/5.0 (X11; FreeBSD amd64; rv:153.0) Gecko/20100101 Firefox/153.0'),
      'linux',
    ],
    ['nothing known', probe('PlayStation 5', 'Mozilla/5.0 (PlayStation 5)'), 'unknown'],
  ])('%s', (_label, input, expected) => {
    expect(detectOs(input)).toBe(expected);
  });

  it.each([
    ['mac', UA.macSafari, 'macos'],
    ['windows', UA.windowsChrome, 'windows'],
    ['linux', UA.linuxFirefox, 'linux'],
    ['android', UA.android, 'android'],
    ['iphone', UA.iPhone, 'ios'],
  ])('falls back to the UA when navigator.platform is empty (%s)', (_label, userAgent, expected) => {
    expect(detectOs(probe('', userAgent))).toBe(expected);
  });

  it('treats a Mac UA with touch points and an empty platform as iPadOS', () => {
    expect(detectOs(probe('', UA.macSafari, 5))).toBe('ios');
  });
});

describe('detectPlatform', () => {
  it('maps Apple platforms to Command and everything else to Control', () => {
    expect(detectPlatform(probe('MacIntel', UA.macSafari, 0, true)).modKey).toBe('meta');
    expect(detectPlatform(probe('MacIntel', UA.macSafari, 5, false)).modKey).toBe('meta');
    expect(detectPlatform(probe('Win32', UA.windowsChrome, 0, true)).modKey).toBe('ctrl');
    expect(detectPlatform(probe('Linux x86_64', UA.linuxFirefox, 0, true)).modKey).toBe('ctrl');
    expect(isApplePlatform('ios')).toBe(true);
    expect(isApplePlatform('android')).toBe(false);
  });

  it('derives the form factor from the OS and the pointer from (pointer: fine)', () => {
    expect(detectPlatform(probe('iPhone', UA.iPhone, 5, false))).toEqual({
      os: 'ios',
      formFactor: 'mobile',
      finePointer: false,
      modKey: 'meta',
    });
    expect(detectPlatform(probe('Linux armv8l', UA.android, 5, false)).formFactor).toBe('mobile');
    // A touch-only Windows tablet is a desktop OS without a fine pointer.
    expect(detectPlatform(probe('Win32', UA.windowsChrome, 10, false))).toEqual({
      os: 'windows',
      formFactor: 'desktop',
      finePointer: false,
      modKey: 'ctrl',
    });
    // An iPad with a trackpad attached reports a fine pointer.
    expect(detectPlatform(probe('MacIntel', UA.macSafari, 5, true)).finePointer).toBe(true);
  });

  it('assumes a fine pointer on desktop and a coarse one on mobile when matchMedia is unavailable', () => {
    expect(detectPlatform(probe('Win32', UA.windowsChrome)).finePointer).toBe(true);
    expect(detectPlatform(probe('iPhone', UA.iPhone, 5)).finePointer).toBe(false);
  });
});

describe('readPlatformProbe', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reads navigator fields and (pointer: fine)', () => {
    vi.stubGlobal('navigator', { platform: 'MacIntel', userAgent: UA.macSafari, maxTouchPoints: 5 });
    const matchMedia = vi.fn((query: string) => ({ matches: query === '(pointer: fine)' }));
    vi.stubGlobal('matchMedia', matchMedia);
    expect(readPlatformProbe()).toEqual({
      platform: 'MacIntel',
      userAgent: UA.macSafari,
      maxTouchPoints: 5,
      finePointer: true,
    });
    expect(matchMedia).toHaveBeenCalledWith('(pointer: fine)');
    expect(detectPlatform().os).toBe('ios');
  });

  it('tolerates a navigator without the fields (jsdom, stripped-down webviews)', () => {
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('matchMedia', undefined);
    expect(readPlatformProbe()).toEqual({ platform: '', userAgent: '', maxTouchPoints: 0, finePointer: undefined });
    expect(detectPlatform().os).toBe('unknown');
  });

  it('reports an unknown pointer when matchMedia is missing or throws', () => {
    vi.stubGlobal('matchMedia', undefined);
    expect(readPlatformProbe().finePointer).toBeUndefined();
    vi.stubGlobal('matchMedia', () => {
      throw new Error('no media queries here');
    });
    expect(readPlatformProbe().finePointer).toBeUndefined();
  });
});
