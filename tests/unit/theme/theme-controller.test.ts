/**
 * ThemeController per platform branch (mocked adapter): web, Tauri macOS/Windows, and the Linux rules —
 * never setTheme(null) at startup; on return to system call it, then apply theme() to data-theme (always — the
 * media query may still be stale), then re-read theme() on every media change and window focus without
 * trusting the media payload.
 */
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import type { Platform, ResolvedTheme, ThemePreference } from '../../../src/platform/types.ts';
import { createThemeController, parseThemePreference, type ThemeController } from '../../../src/theme/index.ts';
import { createFakePlatform, createMemoryStorage, type FakePlatform } from '../shell/harness.tsx';

const COLORS = { light: '#fafafa', dark: '#101010' } as const;
const root = document.documentElement;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function metas(): [HTMLMetaElement, HTMLMetaElement] {
  const [light, dark] = document.head.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  if (!light || !dark) throw new Error('theme-color metas missing');
  return [light, dark];
}

function setup(overrides: Partial<Platform>, stored?: string) {
  const storage = createMemoryStorage(stored === undefined ? {} : { [STORAGE_KEYS.theme]: stored });
  const platform = createFakePlatform(overrides, storage);
  const controller = createThemeController({ platform, themeColors: COLORS, events: window });
  return { platform, storage, controller };
}

/** Lets queued promise callbacks (native calls, reconciles) run. */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

let stops: (() => void)[] = [];
const start = (controller: ThemeController): void => {
  stops.push(controller.start());
};

beforeEach(() => {
  root.removeAttribute('data-theme');
  for (const meta of document.head.querySelectorAll('meta')) meta.remove();
  for (const scheme of ['light', 'dark'] as const) {
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    meta.setAttribute('media', `(prefers-color-scheme: ${scheme})`);
    meta.setAttribute('content', COLORS[scheme]);
    document.head.append(meta);
  }
});

afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
});

describe('parseThemePreference', () => {
  it('reads raw and JSON-encoded values like theme-boot, defaulting to system', () => {
    expect(parseThemePreference('dark')).toBe('dark');
    expect(parseThemePreference('"light"')).toBe('light');
    expect(parseThemePreference('system')).toBe('system');
    expect(parseThemePreference(null)).toBe('system');
    expect(parseThemePreference('{"v":1}')).toBe('system');
    expect(parseThemePreference('"unterminated')).toBe('system');
  });
});

describe.each<[string, Partial<Platform>]>([
  ['web', { kind: 'web', os: 'linux' }],
  ['tauri macOS', { kind: 'tauri', os: 'macos' }],
  ['tauri Windows', { kind: 'tauri', os: 'windows' }],
])('%s', (_name, overrides) => {
  it('startup with an explicit theme: data-theme, both metas, native chrome synced', () => {
    const { platform, controller } = setup(overrides, 'dark');
    start(controller);
    expect(root).toHaveAttribute('data-theme', 'dark');
    expect(metas().map((meta) => meta.content)).toEqual([COLORS.dark, COLORS.dark]);
    expect(platform.mocks.applyThemePreference).toHaveBeenCalledWith('dark');
  });

  it('startup with system: no data-theme, per-scheme metas, and no native call', () => {
    const { platform, controller } = setup(overrides);
    start(controller);
    expect(controller.getPreference()).toBe('system');
    expect(root).not.toHaveAttribute('data-theme');
    expect(metas().map((meta) => meta.content)).toEqual([COLORS.light, COLORS.dark]);
    expect(platform.mocks.applyThemePreference).not.toHaveBeenCalled();
  });

  it('switching: persists the RAW value, applies it and notifies subscribers', async () => {
    const { platform, storage, controller } = setup(overrides);
    start(controller);
    const listener = vi.fn();
    controller.subscribe(listener);

    await controller.setPreference('light');
    expect(storage.get(STORAGE_KEYS.theme)).toBe('light');
    expect(root).toHaveAttribute('data-theme', 'light');
    expect(metas().map((meta) => meta.content)).toEqual([COLORS.light, COLORS.light]);

    await controller.setPreference('system');
    expect(storage.get(STORAGE_KEYS.theme)).toBe('system');
    expect(root).not.toHaveAttribute('data-theme');
    expect(metas().map((meta) => meta.content)).toEqual([COLORS.light, COLORS.dark]);

    expect(platform.mocks.applyThemePreference).toHaveBeenNthCalledWith(1, 'light');
    expect(platform.mocks.applyThemePreference).toHaveBeenNthCalledWith(2, 'system');
    expect(listener).toHaveBeenCalledTimes(2);
    // Off Linux the OS theme is trusted outright: no native read.
    expect('readNativeTheme' in platform).toBe(false);
  });
});

describe('tauri Linux', () => {
  function linux(stored?: string, nativeTheme: ResolvedTheme | null = 'dark') {
    const readNativeTheme = vi.fn<() => Promise<ResolvedTheme | null>>(() => Promise.resolve(nativeTheme));
    const result = setup({ kind: 'tauri', os: 'linux', readNativeTheme }, stored);
    return { ...result, readNativeTheme };
  }

  it('never calls setTheme(null) at startup', () => {
    const { platform, controller } = linux();
    start(controller);
    expect(platform.mocks.applyThemePreference).not.toHaveBeenCalled();
    expect(root).not.toHaveAttribute('data-theme');
  });

  it('syncs explicit themes natively at startup', () => {
    const { platform, controller } = linux('light');
    start(controller);
    expect(platform.mocks.applyThemePreference).toHaveBeenCalledWith('light');
  });

  /** theme() answers whatever `native.value` holds when it is read (the desktop's real theme). */
  function linuxLive(stored: string, initial: ResolvedTheme) {
    const native = { value: initial };
    const result = linux(stored);
    result.readNativeTheme.mockImplementation(() => Promise.resolve(native.value));
    return { ...result, native };
  }

  const focusWindow = (): void => {
    window.dispatchEvent(new FocusEvent('focus'));
  };

  it('return to system: setTheme(null), then pins data-theme to theme()', async () => {
    const { platform, controller, readNativeTheme } = linux('dark', 'dark');
    start(controller);
    const applied = deferred<undefined>();
    platform.mocks.applyThemePreference.mockImplementationOnce(() => applied.promise);

    const done = controller.setPreference('system');
    // Until the native theme is known the previous explicit theme stays: no light flash on a dark desktop.
    expect(root).toHaveAttribute('data-theme', 'dark');
    expect(platform.mocks.applyThemePreference).toHaveBeenLastCalledWith('system');
    expect(readNativeTheme).not.toHaveBeenCalled();

    applied.resolve(undefined);
    await done;
    expect(readNativeTheme).toHaveBeenCalledTimes(1);
    expect(root).toHaveAttribute('data-theme', 'dark');
    expect(metas().map((meta) => meta.content)).toEqual([COLORS.dark, COLORS.dark]);
  });

  it("pins even when the media query still agrees: tao's synthetic flip may land only afterwards", async () => {
    // Dark desktop, explicit Dark → System. setTheme(null) is fire-and-forget: when theme() answers, the
    // media query still reports the old explicit scheme (dark), and only later flips to light.
    const { platform, controller, readNativeTheme } = linuxLive('dark', 'dark');
    platform.emitSystemTheme('dark');
    start(controller);
    await controller.setPreference('system');
    expect(platform.systemTheme()).toBe('dark');
    expect(root).toHaveAttribute('data-theme', 'dark');

    // The late synthetic flip: theme() still says dark, so the page stays dark.
    platform.emitSystemTheme('light');
    await flush();
    expect(readNativeTheme).toHaveBeenCalledTimes(2);
    expect(root).toHaveAttribute('data-theme', 'dark');
  });

  it('every media change re-reads theme() and applies it (the payload is ignored)', async () => {
    const { platform, controller, native } = linuxLive('dark', 'dark');
    start(controller);
    await controller.setPreference('system');

    // A real desktop change to light; the media event's own payload says dark and is not trusted.
    native.value = 'light';
    platform.emitSystemTheme('dark');
    await flush();
    expect(root).toHaveAttribute('data-theme', 'light');
    expect(metas().map((meta) => meta.content)).toEqual([COLORS.light, COLORS.light]);

    native.value = 'dark';
    platform.emitSystemTheme('light');
    await flush();
    expect(root).toHaveAttribute('data-theme', 'dark');
  });

  it('window focus re-reads theme(): catches a desktop change the forced media query never reports', async () => {
    const { controller, native, readNativeTheme } = linuxLive('dark', 'dark');
    start(controller);
    await controller.setPreference('system');
    native.value = 'light';
    focusWindow();
    await flush();
    expect(readNativeTheme).toHaveBeenCalledTimes(2);
    expect(root).toHaveAttribute('data-theme', 'light');
  });

  it('only the latest theme() read applies when replies arrive out of order', async () => {
    const { platform, controller, readNativeTheme } = linux('dark', 'dark');
    start(controller);
    await controller.setPreference('system');
    const older = deferred<ResolvedTheme | null>();
    const newer = deferred<ResolvedTheme | null>();
    readNativeTheme.mockImplementationOnce(() => older.promise).mockImplementationOnce(() => newer.promise);

    platform.emitSystemTheme('light');
    platform.emitSystemTheme('dark');
    newer.resolve('light');
    await flush();
    older.resolve('dark');
    await flush();
    expect(root).toHaveAttribute('data-theme', 'light');
  });

  it('startup in system mode trusts the media query: no theme() reads, no data-theme', async () => {
    const { platform, controller, readNativeTheme } = linux('system', 'dark');
    start(controller);
    platform.emitSystemTheme('dark');
    focusWindow();
    await flush();
    expect(readNativeTheme).not.toHaveBeenCalled();
    expect(root).not.toHaveAttribute('data-theme');
  });

  it('an explicit choice stops following theme()', async () => {
    const { platform, controller, readNativeTheme } = linux('dark', 'dark');
    start(controller);
    await controller.setPreference('system');
    await controller.setPreference('light');
    readNativeTheme.mockClear();
    platform.emitSystemTheme('dark');
    focusWindow();
    await flush();
    expect(readNativeTheme).not.toHaveBeenCalled();
    expect(root).toHaveAttribute('data-theme', 'light');
  });

  it('a newer choice wins over an in-flight return to system', async () => {
    const native = deferred<ResolvedTheme | null>();
    const { controller, readNativeTheme } = linux('dark');
    readNativeTheme.mockImplementationOnce(() => native.promise);
    start(controller);

    const toSystem = controller.setPreference('system');
    await flush();
    await controller.setPreference('light');
    native.resolve('dark');
    await toSystem;
    expect(controller.getPreference()).toBe('light');
    expect(root).toHaveAttribute('data-theme', 'light');
  });

  it('logs and follows the OS when theme() fails, then pins once a later read succeeds', async () => {
    const { platform, controller, readNativeTheme } = linux('dark');
    readNativeTheme.mockRejectedValueOnce(new Error('ipc'));
    start(controller);
    await controller.setPreference('system');
    expect(platform.mocks.log).toHaveBeenCalledWith('warn', 'theme.native.read-failed');
    expect(root).not.toHaveAttribute('data-theme');

    platform.emitSystemTheme('light');
    await flush();
    expect(root).toHaveAttribute('data-theme', 'dark');
  });
});

describe('robustness', () => {
  it('keeps the document theme when the native call fails', async () => {
    const { platform, controller } = setup({ kind: 'tauri', os: 'macos' });
    platform.mocks.applyThemePreference.mockRejectedValueOnce(new Error('denied'));
    start(controller);
    await controller.setPreference('dark');
    expect(root).toHaveAttribute('data-theme', 'dark');
    expect(platform.mocks.log).toHaveBeenCalledWith('warn', 'theme.native.failed');
  });

  it('follows another tab (storage event) without writing back', async () => {
    const { storage, controller } = setup({ kind: 'web' });
    start(controller);
    const set = vi.spyOn(storage, 'set');
    window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEYS.theme, newValue: 'dark' }));
    await Promise.resolve();
    expect(controller.getPreference()).toBe('dark');
    expect(root).toHaveAttribute('data-theme', 'dark');
    expect(set).not.toHaveBeenCalled();

    window.dispatchEvent(new StorageEvent('storage', { key: 'unrelated', newValue: 'light' }));
    expect(controller.getPreference()).toBe('dark');
    // Storage cleared in another tab: back to system.
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    await Promise.resolve();
    expect(controller.getPreference()).toBe('system');
  });

  it('stops listening after stop()', async () => {
    const { controller } = setup({ kind: 'web' });
    const stop = controller.start();
    stop();
    window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEYS.theme, newValue: 'dark' }));
    await Promise.resolve();
    expect(controller.getPreference()).toBe('system');
  });

  it.each<ThemePreference>(['light', 'dark'])('re-choosing %s is a no-op beyond persisting', async (preference) => {
    const { platform, controller } = setup({ kind: 'web' }, preference);
    start(controller);
    platform.mocks.applyThemePreference.mockClear();
    await controller.setPreference(preference);
    expect(platform.mocks.applyThemePreference).not.toHaveBeenCalled();
  });
});

it('the fake platform satisfies the full adapter contract', () => {
  expectTypeOf<FakePlatform>().toExtend<Platform>();
});
