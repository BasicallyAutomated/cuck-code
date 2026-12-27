/**
 * Executes the generated theme-boot script inside a jsdom window built from the transformed index.html,
 * the way a browser runs it (classic script, before first paint).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { STORAGE_KEYS } from '../../config/storage-keys.ts';
import { brand } from '../../tests/fixtures/brands/reference.ts';
import { mustParseColor, toHex } from './color.ts';
import { transformHtml } from './html.ts';
import { createWindow, type TestWindow } from './test-dom.ts';
import { APP_ROOT_ID, BOOT_WATCHDOG_MS, generateThemeBoot, layoutQueries } from './theme-boot.ts';

const template = readFileSync(path.resolve(import.meta.dirname, '../../index.html'), 'utf8');
const page = transformHtml(template, brand, {
  layers: '/layers.css',
  preloadFonts: [],
  themeBoot: '/boot.js',
  icons: [],
  manifest: '/m',
});
const script = generateThemeBoot(brand);

const bg = { light: toHex(mustParseColor(brand.color.bg.light)), dark: toHex(mustParseColor(brand.color.bg.dark)) };

interface BootOptions {
  readonly stored?: string;
  readonly width?: number;
  readonly storageThrows?: boolean;
  /** Runs in the window before theme-boot (e.g. to capture timers). */
  readonly before?: string;
}

const windows: TestWindow[] = [];
afterEach(() => {
  // Closing also cancels the boot watchdog timer each window armed.
  for (const window of windows.splice(0)) window.close();
});

async function boot(options: BootOptions = {}): Promise<TestWindow> {
  const window = await createWindow(page);
  windows.push(window);
  if (options.before !== undefined) window.eval(options.before);
  if (options.stored !== undefined) window.localStorage.setItem(STORAGE_KEYS.theme, options.stored);
  const width = options.width ?? 1280;
  // jsdom has no matchMedia; evaluate the two min-width queries theme-boot uses against a fake viewport.
  window.matchMedia = (query: string) => {
    const min = /\(min-width: (\d+)px\)/.exec(query)?.[1];
    return { media: query, matches: min !== undefined && width >= Number(min) };
  };
  if (options.storageThrows === true) {
    window.eval("Object.defineProperty(window, 'localStorage', { get() { throw new Error('SecurityError'); } });");
  }
  window.eval(script);
  return window;
}

const root = (window: TestWindow) => window.document.documentElement;
const themeColors = (window: TestWindow): (string | null)[] =>
  Array.from(window.document.querySelectorAll('meta[name="theme-color"]'), (meta) => meta.getAttribute('content'));

describe('theme-boot', () => {
  it('is a classic script with no imports or exports', () => {
    expect(script).not.toMatch(/^\s*(?:import|export)\s/m);
    expect(script).toContain(JSON.stringify(STORAGE_KEYS.theme));
  });

  it('follows the OS when nothing (or "system") is stored: no data-theme, metas untouched', async () => {
    for (const stored of [undefined, 'system', 'bogus']) {
      const window = await boot(stored === undefined ? {} : { stored });
      expect(root(window).hasAttribute('data-theme')).toBe(false);
      expect(themeColors(window)).toEqual([bg.light, bg.dark]);
    }
  });

  it.each(['light', 'dark'] as const)(
    'applies an explicit %s theme and rewrites both theme-color metas',
    async (theme) => {
      for (const stored of [theme, JSON.stringify(theme)]) {
        const window = await boot({ stored });
        expect(root(window).getAttribute('data-theme')).toBe(theme);
        expect(themeColors(window)).toEqual([bg[theme], bg[theme]]);
      }
    },
  );

  it('survives blocked storage', async () => {
    const window = await boot({ storageThrows: true });
    expect(root(window).hasAttribute('data-theme')).toBe(false);
    expect(root(window).getAttribute('data-layout')).toBe('expanded');
  });

  it('sets data-layout with LayoutController semantics (compact < medium ≤ medium < expanded ≤ expanded)', async () => {
    const { medium, expanded } = brand.breakpoints;
    const cases: [number, string][] = [
      [320, 'compact'],
      [medium - 1, 'compact'],
      [medium, 'medium'],
      [expanded - 1, 'medium'],
      [expanded, 'expanded'],
      [2560, 'expanded'],
    ];
    for (const [width, layout] of cases) {
      expect(root(await boot({ width })).getAttribute('data-layout'), `${String(width)}px`).toBe(layout);
    }
    expect(layoutQueries(brand.breakpoints)).toEqual({
      medium: `(min-width: ${String(medium)}px)`,
      expanded: `(min-width: ${String(expanded)}px)`,
    });
  });

  it('scales the breakpoints with the root text size, like LayoutController (200% text: desktop is medium)', async () => {
    const { medium, expanded } = brand.breakpoints;
    const doubled = "document.documentElement.style.setProperty('font-size', '32px');";
    expect(root(await boot({ before: doubled, width: medium * 2 })).getAttribute('data-layout')).toBe('medium');
    expect(root(await boot({ before: doubled, width: expanded })).getAttribute('data-layout')).toBe('compact');
    expect(root(await boot({ before: doubled, width: expanded * 2 })).getAttribute('data-layout')).toBe('expanded');
    expect(root(await boot({ before: doubled, width: medium * 2 - 1 })).getAttribute('data-layout')).toBe('compact');
    expect(layoutQueries(brand.breakpoints, 2)).toEqual({
      medium: `(min-width: ${String(medium * 2)}px)`,
      expanded: `(min-width: ${String(expanded * 2)}px)`,
    });
  });

  it('reveals the static boot-error block when main.tsx flags a failed start', async () => {
    const window = await boot();
    const block = window.document.getElementById('app-boot-error');
    expect(block?.hasAttribute('hidden')).toBe(true);
    root(window).setAttribute('data-boot-error', 'true');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(block?.hasAttribute('hidden')).toBe(false);
  });

  it('flags a failed start when the entry module script fails to load', async () => {
    const window = await boot();
    window.eval(`
      var entry = document.createElement('script');
      entry.type = 'module';
      document.head.appendChild(entry);
      entry.dispatchEvent(new Event('error'));
    `);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(root(window).getAttribute('data-boot-error')).toBe('true');
    expect(window.document.getElementById('app-boot-error')?.hasAttribute('hidden')).toBe(false);
  });

  describe('boot failures main() cannot see (before the first commit)', () => {
    const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
    const failed = (window: TestWindow): boolean => root(window).getAttribute('data-boot-error') === 'true';
    const blockHidden = (window: TestWindow): boolean | undefined =>
      window.document.getElementById('app-boot-error')?.hasAttribute('hidden');
    const uncaught = (window: TestWindow, filename: string): void => {
      window.eval(
        `window.dispatchEvent(new ErrorEvent('error', { message: 'SyntaxError: Unexpected token', filename: ${JSON.stringify(filename)} }));`,
      );
    };
    const commit = (window: TestWindow): void => {
      window.eval(
        `document.getElementById(${JSON.stringify(APP_ROOT_ID)}).appendChild(document.createElement('main'));`,
      );
    };

    it('flags a module that fails to parse or throws while evaluating (an ErrorEvent on window)', async () => {
      const window = await boot();
      uncaught(window, 'http://localhost/assets/index-abc123.js');
      await tick();
      expect(failed(window)).toBe(true);
      expect(blockHidden(window)).toBe(false);
    });

    it('ignores uncaught errors from other origins (extensions, injected scripts)', async () => {
      const window = await boot();
      uncaught(window, 'chrome-extension://abcdef/content.js');
      uncaught(window, 'http://localhost.evil.example/x.js');
      await tick();
      expect(failed(window)).toBe(false);
      expect(blockHidden(window)).toBe(true);
    });

    it('flags an unhandled rejection', async () => {
      const window = await boot();
      window.eval("window.dispatchEvent(new Event('unhandledrejection'));");
      await tick();
      expect(failed(window)).toBe(true);
    });

    it('flags an app that has not committed a watchdog interval after load', async () => {
      const capture =
        'window.__timers = []; window.setTimeout = function (fn, ms) { window.__timers.push([fn, ms]); return 1; };';
      const timers = (window: TestWindow) => window.eval('window.__timers') as [() => void, number][];

      const hung = await boot({ before: capture });
      hung.eval("window.dispatchEvent(new Event('load'));");
      expect(timers(hung).map(([, ms]) => ms)).toEqual([BOOT_WATCHDOG_MS]);
      timers(hung)[0]?.[0]();
      await tick();
      expect(failed(hung)).toBe(true);

      const slowButFine = await boot({ before: capture });
      slowButFine.eval("window.dispatchEvent(new Event('load'));");
      commit(slowButFine);
      await tick();
      timers(slowButFine)[0]?.[0]();
      await tick();
      expect(failed(slowButFine)).toBe(false);
    });

    it('withdraws its own flag when the app commits anyway, then leaves runtime errors to the app', async () => {
      const window = await boot();
      uncaught(window, 'http://localhost/assets/lazy-abc123.js');
      await tick();
      expect(failed(window)).toBe(true);
      commit(window);
      await tick();
      expect(root(window).hasAttribute('data-boot-error')).toBe(false);
      expect(blockHidden(window)).toBe(true);
      uncaught(window, 'http://localhost/assets/index-abc123.js');
      window.eval("window.dispatchEvent(new Event('unhandledrejection'));");
      await tick();
      expect(failed(window)).toBe(false);
    });

    it('keeps a failure main.tsx reports after the first commit', async () => {
      const window = await boot();
      commit(window);
      await tick();
      root(window).setAttribute('data-boot-error', 'true');
      await tick();
      expect(blockHidden(window)).toBe(false);
    });
  });
});

describe('theme-boot › personalisation (config/personalize.ts)', () => {
  const dusk = { light: '#f4e7db', dark: '#231925' };
  const personalized = generateThemeBoot(brand, {
    accessibility: true,
    readingFont: true,
    themes: [{ id: 'dusk', bg: dusk }],
  });

  async function bootWith(
    stored: unknown,
    os: { readonly reduce?: boolean; readonly more?: boolean } = {},
    source = personalized,
  ): Promise<TestWindow> {
    const window = await createWindow(page);
    windows.push(window);
    if (stored !== undefined) window.localStorage.setItem(STORAGE_KEYS.personalize, JSON.stringify(stored));
    window.matchMedia = (query: string) => ({
      media: query,
      matches:
        (query.includes('prefers-reduced-motion') && os.reduce === true) ||
        (query.includes('prefers-contrast') && os.more === true),
    });
    window.eval(source);
    return window;
  }

  it('always resolves reduced motion: the choice, else the OS', async () => {
    expect(root(await bootWith(undefined)).getAttribute('data-reduced-motion')).toBe('false');
    expect(root(await bootWith(undefined, { reduce: true })).getAttribute('data-reduced-motion')).toBe('true');
    expect(root(await bootWith({ motion: 'reduce' })).getAttribute('data-reduced-motion')).toBe('true');
    expect(root(await bootWith({ motion: 'full' }, { reduce: true })).getAttribute('data-reduced-motion')).toBe(
      'false',
    );
    // Without the accessibility choices the OS decides, whatever is stored.
    expect(root(await bootWith({ motion: 'reduce' }, {}, script)).getAttribute('data-reduced-motion')).toBe('false');
  });

  it('applies the accessibility choices before the first paint', async () => {
    const window = await bootWith({
      contrast: 'more',
      textSize: 'largest',
      underlineLinks: true,
      focusEmphasis: true,
      font: 'reading',
    });
    expect(root(window).getAttribute('data-high-contrast')).toBe('true');
    expect(root(window).getAttribute('data-text-size')).toBe('largest');
    expect(root(window).getAttribute('data-underline-links')).toBe('true');
    expect(root(window).getAttribute('data-focus-emphasis')).toBe('true');
    expect(root(window).getAttribute('data-font')).toBe('reading');
    // System contrast follows the OS; `standard` refuses it; an unknown text size is the default (no attribute).
    expect(root(await bootWith({}, { more: true })).getAttribute('data-high-contrast')).toBe('true');
    expect(root(await bootWith({ contrast: 'standard' }, { more: true })).getAttribute('data-high-contrast')).toBe(
      'false',
    );
    expect(root(await bootWith({ textSize: 'huge' })).hasAttribute('data-text-size')).toBe(false);
  });

  it('ignores the accessibility choices when the build does not offer them', async () => {
    const window = await bootWith({ contrast: 'more', textSize: 'largest', font: 'reading' }, {}, script);
    for (const name of ['data-high-contrast', 'data-text-size', 'data-font'])
      expect(root(window).hasAttribute(name)).toBe(false);
  });

  it('applies a selectable theme and its page colours; an unknown one is ignored', async () => {
    const window = await bootWith({ theme: 'dusk' });
    expect(root(window).getAttribute('data-brand-theme')).toBe('dusk');
    expect(themeColors(window)).toEqual([dusk.light, dusk.dark]);
    const unknown = await bootWith({ theme: 'neon' });
    expect(root(unknown).hasAttribute('data-brand-theme')).toBe(false);
    expect(themeColors(unknown)).toEqual([bg.light, bg.dark]);
  });

  it('survives unreadable storage', async () => {
    const window = await createWindow(page);
    windows.push(window);
    window.localStorage.setItem(STORAGE_KEYS.personalize, '{not json');
    window.matchMedia = (query: string) => ({ media: query, matches: false });
    window.eval(personalized);
    expect(root(window).getAttribute('data-reduced-motion')).toBe('false');
    expect(root(window).hasAttribute('data-brand-theme')).toBe(false);
  });
});
