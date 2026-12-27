/**
 * ThemeController — the device-local theme preference (`system | light | dark`) and everything that follows
 * from it. Not part of `PATCH /v1/settings`: theme-boot must read it synchronously before first paint.
 *
 *  - Storage: RAW string under STORAGE_KEYS.theme (theme-boot cannot read a versioned envelope; see
 *    src/lib/storage.ts). Anything unreadable means 'system', exactly like theme-boot.
 *  - system   → no `data-theme`: `:root { color-scheme: light dark }` follows the OS, and both theme-color
 *               metas keep their per-scheme colors.
 *  - explicit → `data-theme` + both theme-color metas set to that scheme (browser chrome matches), plus
 *               `platform.applyThemePreference` so the native title bar matches (Tauri).
 *  - Startup never calls `applyThemePreference('system')`: the window already follows the OS, and on Linux
 *    `setTheme(null)` is actively harmful (below).
 *
 * Linux (Tauri) rules — tao 0.37 bug, upstream tao#1378:
 *  `setTheme(null)` forces GTK prefer-dark OFF, so WebKitGTK reports `prefers-color-scheme: light` even on a
 *  dark desktop until the next portal event, while the window's `theme()` (read from the portal once no
 *  explicit theme is set) reports the real desktop theme. `onThemeChanged` never reaches the window on Linux
 *  (dummy window id), so it is not used at all. The media query is therefore never trusted after a return
 *  to system — and its synthetic flip lands at an unknown time: `setTheme(null)` is fire-and-forget through
 *  tao's event loop and WebKitGTK's web process, so the media query can still report the OLD (explicit)
 *  scheme when theme() already answers. So, when the user RETURNS to system:
 *    1. call `applyThemePreference('system')` (setTheme(null)), keeping the old data-theme meanwhile (no flash);
 *    2. pin `data-theme` to `readNativeTheme()` — always, whatever the media query says at that moment;
 *    3. from then on (until the next explicit choice or restart), on every media change and every time the
 *       window regains focus, re-read theme() and apply it. The media event is only a cue; its payload is
 *       ignored. Focus covers a desktop change that leaves the (forced) media query untouched: the user
 *       changes the theme elsewhere and comes back. The GTK header bar may still lag until tao#1378 ships.
 *  At startup none of this applies: setTheme(null) was never called, so the media query is trustworthy.
 */
import { brand } from '#brand';
import { STORAGE_KEYS } from '../../config/storage-keys.ts';
import type { Platform, ResolvedTheme, ThemePreference } from '../platform/types.ts';

export const THEME_PREFERENCES = ['system', 'light', 'dark'] as const satisfies readonly ThemePreference[];

export const THEME_ATTRIBUTE = 'data-theme';
const THEME_COLOR_SELECTOR = 'meta[name="theme-color"]';
const DARK_SCHEME = 'dark';

/** The platform surface the controller uses (a mock adapter in tests only has to provide this). */
export type ThemePlatform = Pick<
  Platform,
  'kind' | 'os' | 'storage' | 'subscribeSystemTheme' | 'applyThemePreference' | 'readNativeTheme' | 'log'
>;

/** Where window-level events come from (`window`, or a stand-in in tests). */
type WindowEventSource = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;

export interface ThemeControllerOptions {
  readonly platform: ThemePlatform;
  /** Receives `data-theme`; default <html>. Its document's theme-color metas are rewritten too. */
  readonly root?: HTMLElement;
  /**
   * theme-color per scheme; default the brand's background colors (what the brand plugin emits). A function is read
   * at every change (the person's chosen theme has its own page colours: src/theme/personalize-controller.ts).
   */
  readonly themeColors?: Readonly<Record<ResolvedTheme, string>> | (() => Readonly<Record<ResolvedTheme, string>>);
  /**
   * Source of `storage` (cross-tab sync) and `focus` (Linux native re-check) events; default `window`,
   * null to disable both.
   */
  readonly events?: WindowEventSource | null;
}

/** Function properties (not methods): safe to pass around unbound, e.g. to useSyncExternalStore. */
export interface ThemeController {
  readonly getPreference: () => ThemePreference;
  /** Listener runs when the preference changes (useSyncExternalStore-compatible). */
  readonly subscribe: (listener: () => void) => () => void;
  /** Persists and applies a preference; resolves once the native side has been synced. */
  readonly setPreference: (preference: ThemePreference) => Promise<void>;
  /** Applies the stored preference and starts following the OS / other tabs. Returns the stop function. */
  readonly start: () => () => void;
}

/** Same tolerance as theme-boot: a bare value or a JSON-encoded string; anything else is 'system'. */
export function parseThemePreference(raw: string | null): ThemePreference {
  if (raw === null) return 'system';
  let value: unknown = raw;
  if (raw.startsWith('"')) {
    try {
      value = JSON.parse(raw);
    } catch {
      return 'system';
    }
  }
  return value === 'light' || value === 'dark' ? value : 'system';
}

export function createThemeController(options: ThemeControllerOptions): ThemeController {
  const { platform } = options;
  const fallbackColors = { light: brand.color.bg.light, dark: brand.color.bg.dark };
  const colorsNow = (): Readonly<Record<ResolvedTheme, string>> => {
    const option = options.themeColors;
    return typeof option === 'function' ? option() : (option ?? fallbackColors);
  };
  const resolveRoot = (): HTMLElement => options.root ?? document.documentElement;
  const resolveEvents = (): WindowEventSource | null => (options.events === undefined ? window : options.events);
  const linuxNative = platform.kind === 'tauri' && platform.os === 'linux';
  const listeners = new Set<() => void>();

  let preference = parseThemePreference(platform.storage.get(STORAGE_KEYS.theme));
  /**
   * Linux only: the user returned to system this session, so setTheme(null) has made the media query
   * untrustworthy and data-theme mirrors the window's theme() instead (see the header).
   */
  let followNative = false;
  /** Bumped by every preference change, so async work started for an older choice never applies. */
  let generation = 0;
  /** Bumped by every theme() read, so only the latest read applies (IPC replies may arrive out of order). */
  let nativeRead = 0;

  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };

  /** null = follow the OS (no data-theme; each theme-color meta back to its own scheme). */
  const applyDocument = (theme: ResolvedTheme | null): void => {
    const root = resolveRoot();
    if (theme === null) root.removeAttribute(THEME_ATTRIBUTE);
    else root.setAttribute(THEME_ATTRIBUTE, theme);
    const colors = colorsNow();
    for (const meta of root.ownerDocument.querySelectorAll(THEME_COLOR_SELECTOR)) {
      const scheme: ResolvedTheme = theme ?? (meta.getAttribute('media')?.includes(DARK_SCHEME) ? 'dark' : 'light');
      meta.setAttribute('content', colors[scheme]);
    }
  };

  const syncNative = async (next: ThemePreference): Promise<void> => {
    try {
      await platform.applyThemePreference(next);
    } catch {
      platform.log('warn', 'theme.native.failed');
    }
  };

  const readNative = async (): Promise<ResolvedTheme | null> => {
    try {
      return (await platform.readNativeTheme?.()) ?? null;
    } catch {
      platform.log('warn', 'theme.native.read-failed');
      return null;
    }
  };

  /**
   * Linux after a return to system: data-theme := theme(). If theme() cannot be read, data-theme is dropped
   * (follow the media query, the best remaining signal) until a later read succeeds.
   */
  const syncToNative = async (): Promise<void> => {
    const current = generation;
    const read = ++nativeRead;
    const native = await readNative();
    if (current !== generation || read !== nativeRead || !followNative) return;
    applyDocument(native);
  };

  const apply = async (next: ThemePreference, persist: boolean): Promise<void> => {
    if (persist) platform.storage.set(STORAGE_KEYS.theme, next);
    // Re-choosing the current value must not cancel its in-flight native sync (Linux reconcile below).
    if (next === preference) return;
    const current = ++generation;
    preference = next;
    followNative = false;
    notify();

    if (next !== 'system') {
      applyDocument(next);
      await syncNative(next);
      return;
    }
    if (!linuxNative) {
      applyDocument(null);
      await syncNative('system');
      return;
    }
    // Linux: the previous explicit data-theme stays until the native theme is known (no light flash).
    await syncNative('system');
    if (current !== generation) return;
    followNative = true;
    await syncToNative();
  };

  /** The media query changed, or the window regained focus: a cue to re-read theme() (Linux only). */
  const onNativeCue = (): void => {
    if (followNative) void syncToNative();
  };

  const onStorage = (event: Event): void => {
    if (!(event instanceof StorageEvent)) return;
    // Another tab changed (or cleared) the preference: follow it without writing it back.
    if (event.key !== null && event.key !== STORAGE_KEYS.theme) return;
    void apply(parseThemePreference(event.key === null ? null : event.newValue), false);
  };

  return {
    getPreference: () => preference,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setPreference: (next) => apply(next, true),
    start: () => {
      generation += 1;
      // Nothing has called setTheme(null) yet (the app starts its controller once; StrictMode's extra
      // start/stop comes before any user choice), so the media query is trustworthy.
      followNative = false;
      const stored = parseThemePreference(platform.storage.get(STORAGE_KEYS.theme));
      if (stored !== preference) {
        preference = stored;
        notify();
      }
      // theme-boot already did this before first paint; re-applying covers a value changed since then.
      applyDocument(preference === 'system' ? null : preference);
      if (preference !== 'system') void syncNative(preference);
      const events = resolveEvents();
      events?.addEventListener('storage', onStorage);
      // Only Linux needs native cues; elsewhere CSS follows the media query on its own.
      const stopSystem = linuxNative ? platform.subscribeSystemTheme(onNativeCue) : () => undefined;
      if (linuxNative) events?.addEventListener('focus', onNativeCue);
      return () => {
        generation += 1;
        followNative = false;
        stopSystem();
        events?.removeEventListener('storage', onStorage);
        if (linuxNative) events?.removeEventListener('focus', onNativeCue);
      };
    },
  };
}
