/**
 * PersonalizeController — the person's theme and accessibility choices (config/personalize.ts) and everything that
 * follows from them: the root attributes the generated tokens respond to, the theme-color metas, the reading font.
 * Device-local first (raw JSON under STORAGE_KEYS.personalize, which theme-boot reads before the first paint, so a
 * reload never flashes the default look); `src/app/personalize/sync.ts` mirrors it to the person's account
 * (capability `personalize.sync`).
 *
 *  - Motion is resolved here and by theme-boot, in every build: `data-reduced-motion` is the person's choice, else
 *    the OS (prefers-reduced-motion), and follows OS changes live. It is the one signal CSS and JS read for reduced
 *    motion (`prefersReducedMotion()` in packages/ui/src/lib/motion.ts).
 *  - With `personalize.accessibility` off, stored accessibility choices are ignored (no contrast, text-size, link or
 *    focus attribute: the brand's media-query fallbacks apply); with `personalize.themes` off, the main brand only.
 *  - Another tab's change arrives through the `storage` event and is applied without writing it back.
 */
import { CAPABILITIES } from '../../config/capabilities.ts';
import {
  DEFAULT_PERSONALIZATION,
  DEFAULT_THEME,
  normalizePersonalization,
  PERSONALIZE_ATTRIBUTES,
  type Personalization,
} from '../../config/personalize.ts';
import { STORAGE_KEYS } from '../../config/storage-keys.ts';
import type { Platform, ResolvedTheme } from '../platform/types.ts';

/** A theme people may pick: `default` (the main brand) or a variant, with its page colours. */
export interface ThemeInfo {
  readonly id: string;
  readonly bg: Readonly<Record<ResolvedTheme, string>>;
}

/** The OS accessibility preferences the "System" choices follow. */
export interface OsSignals {
  readonly reducedMotion: boolean;
  readonly moreContrast: boolean;
}

/** Where a change came from: the person (sync sends it), or the account / another tab (it is only applied). */
export type PersonalizeOrigin = 'user' | 'remote';

export interface PersonalizeControllerOptions {
  readonly platform: Pick<Platform, 'storage' | 'log'>;
  /** The themes the build offers, `default` first (virtual:brand-themes › THEMES). */
  readonly themes: readonly ThemeInfo[];
  /** Loads the reading font's faces (virtual:brand-themes › loadReadingFont); null when none is offered. */
  readonly loadReadingFont: (() => Promise<void>) | null;
  /** Receives the attributes; default <html>. */
  readonly root?: HTMLElement;
  /** OS preference queries; default `window.matchMedia` (absent: never matches). */
  readonly matchMedia?: ((query: string) => MediaQueryList) | null;
  /** `storage` events from other tabs; default `window`, null to disable. */
  readonly events?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null;
  /** The clock for `changedAt` (tests). */
  readonly now?: () => string;
  /** Test seams: the capability switches (default the shipped ones). */
  readonly switches?: {
    readonly accessibility: boolean;
    readonly readingFont: boolean;
    readonly themes: boolean;
  };
}

export interface PersonalizeController {
  readonly get: () => Personalization;
  /** Listener runs on every change (useSyncExternalStore-compatible). */
  readonly subscribe: (listener: () => void) => () => void;
  /**
   * Applies and stores a change. `origin: 'user'` (default) stamps it (`changedAt`) and tells `onUserChange` listeners
   * (the sync); `remote` (the account's record) clears the stamp: the device then matches the account.
   */
  readonly set: (patch: Partial<Personalization>, origin?: PersonalizeOrigin) => void;
  /** When the person last changed a choice on this device (ISO), or null: never, or since the account's record. */
  readonly changedAt: () => string | null;
  /** Runs after each change the person made, with the full new record. */
  readonly onUserChange: (listener: (next: Personalization) => void) => () => void;
  /** The themes offered (only `default` when `personalize.themes` is off). */
  readonly themes: readonly ThemeInfo[];
  /** The current theme's page colours (the theme-color metas; ThemeController reads them too). */
  readonly pageColors: () => Readonly<Record<ResolvedTheme, string>>;
  /** Whether motion is reduced right now (the choice, else the OS). */
  readonly reducedMotion: () => boolean;
  /** What the OS asks for (a stable object until it changes; `subscribe` tells): the "System" status lines. */
  readonly osSignals: () => OsSignals;
  /** Applies the stored record and starts following the OS and other tabs. Returns the stop function. */
  readonly start: () => () => void;
}

const MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const CONTRAST_QUERY = '(prefers-contrast: more)';
const THEME_COLOR_SELECTOR = 'meta[name="theme-color"]';

export function createPersonalizeController(options: PersonalizeControllerOptions): PersonalizeController {
  const { platform } = options;
  const switches = options.switches ?? {
    accessibility: CAPABILITIES.personalize.accessibility,
    readingFont: CAPABILITIES.personalize.accessibility && CAPABILITIES.personalize.readingFont,
    themes: CAPABILITIES.personalize.themes,
  };
  const themes = switches.themes ? options.themes : options.themes.filter((theme) => theme.id === DEFAULT_THEME);
  const themeIds = themes.map((theme) => theme.id);
  const resolveRoot = (): HTMLElement => options.root ?? document.documentElement;
  const resolveEvents = () => (options.events === undefined ? window : options.events);
  const matchMedia =
    options.matchMedia === undefined
      ? typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? (query: string) => window.matchMedia(query)
        : null
      : options.matchMedia;
  const listeners = new Set<() => void>();
  const userListeners = new Set<(next: Personalization) => void>();
  let fontRequested = false;

  /** What applies: a switched-off part keeps its default whatever is stored. */
  const effective = (record: unknown): Personalization => {
    const value = normalizePersonalization(record, themeIds);
    return {
      ...value,
      ...(switches.accessibility
        ? {}
        : {
            motion: DEFAULT_PERSONALIZATION.motion,
            contrast: DEFAULT_PERSONALIZATION.contrast,
            textSize: DEFAULT_PERSONALIZATION.textSize,
            underlineLinks: DEFAULT_PERSONALIZATION.underlineLinks,
            focusEmphasis: DEFAULT_PERSONALIZATION.focusEmphasis,
          }),
      ...(switches.readingFont ? {} : { font: DEFAULT_PERSONALIZATION.font }),
    };
  };

  /** The stored record: the choices, and when the person last changed one on this device (null: never, or synced). */
  const readStored = (): { readonly choices: Personalization; readonly changedAt: string | null } => {
    const raw = platform.storage.get(STORAGE_KEYS.personalize);
    let value: unknown;
    try {
      value = raw === null ? null : JSON.parse(raw);
    } catch {
      value = null;
    }
    const stamp = typeof value === 'object' && value !== null ? (value as Record<string, unknown>)['changedAt'] : null;
    return { choices: effective(value), changedAt: typeof stamp === 'string' ? stamp : null };
  };
  const read = (): Personalization => readStored().choices;

  let current = read();
  let changedAt = readStored().changedAt;
  const now = options.now ?? (() => new Date().toISOString());

  const osMatches = (query: string): boolean => {
    try {
      return matchMedia?.(query).matches ?? false;
    } catch {
      return false;
    }
  };

  const readOs = (): OsSignals => ({
    reducedMotion: osMatches(MOTION_QUERY),
    moreContrast: osMatches(CONTRAST_QUERY),
  });
  let os: OsSignals = { reducedMotion: false, moreContrast: false };

  const reducedMotion = (): boolean =>
    current.motion === 'reduce' ? true : current.motion === 'full' ? false : osMatches(MOTION_QUERY);

  const pageColors = (): Readonly<Record<ResolvedTheme, string>> =>
    (themes.find((theme) => theme.id === current.theme) ?? themes[0])?.bg ?? { light: '', dark: '' };

  const toggle = (root: HTMLElement, name: string, value: string | null): void => {
    if (value === null) root.removeAttribute(name);
    else root.setAttribute(name, value);
  };

  const apply = (): void => {
    const root = resolveRoot();
    const attrs = PERSONALIZE_ATTRIBUTES;
    root.setAttribute(attrs.motion, String(reducedMotion()));
    if (switches.accessibility) {
      const more =
        current.contrast === 'more' ? true : current.contrast === 'standard' ? false : osMatches(CONTRAST_QUERY);
      root.setAttribute(attrs.contrast, String(more));
      toggle(root, attrs.textSize, current.textSize === DEFAULT_PERSONALIZATION.textSize ? null : current.textSize);
      toggle(root, attrs.underlineLinks, current.underlineLinks ? 'true' : null);
      toggle(root, attrs.focusEmphasis, current.focusEmphasis ? 'true' : null);
    }
    const reading = switches.readingFont && current.font === 'reading' && options.loadReadingFont !== null;
    toggle(root, attrs.font, reading ? 'reading' : null);
    if (reading && !fontRequested) {
      fontRequested = true;
      options.loadReadingFont().catch(() => {
        fontRequested = false;
        platform.log('warn', 'personalize.reading-font.failed');
      });
    }
    toggle(root, attrs.theme, current.theme === DEFAULT_THEME ? null : current.theme);
    // The browser chrome follows the chosen theme's page: an explicit scheme paints both metas with it.
    const colors = pageColors();
    const explicit = root.getAttribute('data-theme');
    for (const meta of root.ownerDocument.querySelectorAll(THEME_COLOR_SELECTOR)) {
      const scheme: ResolvedTheme =
        explicit === 'light' || explicit === 'dark'
          ? explicit
          : meta.getAttribute('media')?.includes('dark') === true
            ? 'dark'
            : 'light';
      if (colors[scheme] !== '') meta.setAttribute('content', colors[scheme]);
    }
  };

  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };

  const onStorage = (event: Event): void => {
    if (!(event instanceof StorageEvent)) return;
    if (event.key !== null && event.key !== STORAGE_KEYS.personalize) return;
    const stored = readStored();
    current = stored.choices;
    changedAt = stored.changedAt;
    apply();
    notify();
  };

  const onOsChange = (): void => {
    os = readOs();
    apply();
    notify();
  };

  return {
    get: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set: (patch, origin = 'user') => {
      const next = effective({ ...current, ...patch });
      const same = (Object.keys(next) as (keyof Personalization)[]).every((key) => next[key] === current[key]);
      // A remote record always resets the stamp: the device then holds what the account holds.
      if (same && origin === 'user') return;
      current = next;
      changedAt = origin === 'user' ? now() : null;
      platform.storage.set(STORAGE_KEYS.personalize, JSON.stringify({ ...current, changedAt }));
      if (same) return;
      apply();
      notify();
      if (origin === 'user') for (const listener of [...userListeners]) listener(current);
    },
    onUserChange: (listener) => {
      userListeners.add(listener);
      return () => {
        userListeners.delete(listener);
      };
    },
    changedAt: () => changedAt,
    themes,
    pageColors,
    reducedMotion,
    osSignals: () => os,
    start: () => {
      os = readOs();
      const stored = readStored();
      const changed = JSON.stringify(stored.choices) !== JSON.stringify(current);
      current = stored.choices;
      changedAt = stored.changedAt;
      // theme-boot did this before the first paint; re-applying covers a change since (and loads the font).
      apply();
      if (changed) notify();
      const queries = [MOTION_QUERY, ...(switches.accessibility ? [CONTRAST_QUERY] : [])].flatMap((query) => {
        try {
          const list = matchMedia?.(query);
          return list === undefined ? [] : [list];
        } catch {
          return [];
        }
      });
      for (const list of queries) list.addEventListener('change', onOsChange);
      const events = resolveEvents();
      events?.addEventListener('storage', onStorage);
      return () => {
        for (const list of queries) list.removeEventListener('change', onOsChange);
        events?.removeEventListener('storage', onStorage);
      };
    },
  };
}
