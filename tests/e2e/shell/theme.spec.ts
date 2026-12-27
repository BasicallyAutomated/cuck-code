/**
 * Theme preference end to end: an explicit choice applies at once, is stored raw for theme-boot, and is in
 * place BEFORE the first paint after a reload (no flash); "System" drops data-theme and follows the OS.
 */
import type { Page } from '@playwright/test';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { brand } from '../brand.ts';
import { expect, test } from '../fixtures.ts';
import {
  computedColor,
  en,
  expectedShellColors,
  firstContentfulPaint,
  openSettings,
  reapplyScheme,
  SAMPLE_HEADING,
  SAMPLE_PAGE,
  settingsDialog,
  shellColors,
} from './support.ts';

interface PaintProbe {
  readonly at: 'theme-set' | 'first-frame' | 'dom-content-loaded';
  /** performance.now() when it was recorded. */
  readonly time: number;
  readonly theme: string | null;
  readonly colorScheme: string;
}

declare global {
  interface Window {
    __themeProbe?: PaintProbe[];
  }
}

/**
 * Records data-theme + the resolved color-scheme: when data-theme first lands on <html>, at the first frame
 * callback and at DOMContentLoaded. <html> is read lazily: an init script can run before the document has it.
 */
function installPaintProbe(): void {
  const record = (at: PaintProbe['at']): void => {
    const root = document.querySelector('html');
    (window.__themeProbe ??= []).push({
      at,
      time: performance.now(),
      theme: root?.getAttribute('data-theme') ?? null,
      colorScheme: root === null ? '' : getComputedStyle(root).colorScheme,
    });
  };
  const noteThemeSet = (): void => {
    const seen = (window.__themeProbe ?? []).some((probe) => probe.at === 'theme-set');
    if (!seen && document.querySelector('html')?.hasAttribute('data-theme') === true) record('theme-set');
  };
  noteThemeSet();
  new MutationObserver(noteThemeSet).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  requestAnimationFrame(() => {
    record('first-frame');
  });
  document.addEventListener('DOMContentLoaded', () => {
    record('dom-content-loaded');
  });
}

async function chooseTheme(page: Page, label: string): Promise<void> {
  const group = page.getByRole('group', { name: en.settings.appearance.theme.label });
  const option = group.getByRole('button', { name: label });
  await option.click();
  await expect(option).toHaveAttribute('aria-pressed', 'true');
}

async function themeColorContents(page: Page): Promise<string[]> {
  return page
    .locator('meta[name="theme-color"]')
    .evaluateAll((metas) => metas.map((meta) => meta.getAttribute('content') ?? ''));
}

test.describe('theme preference (OS light)', () => {
  test.use({ colorScheme: 'light' });

  test('an explicit theme persists and is applied before the first paint (no flash)', async ({
    page,
    scenario,
    browserName,
  }) => {
    await scenario.goto(SAMPLE_PAGE);
    await reapplyScheme(page, 'light');
    await openSettings(page, 'appearance');

    await chooseTheme(page, en.settings.appearance.theme.dark);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    // Stored RAW: the pre-paint theme-boot script cannot read a versioned envelope.
    expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEYS.theme)).toBe('dark');
    const dark = await computedColor(page, brand.color.bg.dark);
    const darkShell = await expectedShellColors(page, 'dark');
    expect(await shellColors(page)).toEqual(darkShell);
    // Browser chrome follows the explicit choice, whatever the OS scheme.
    for (const content of await themeColorContents(page)) expect(await computedColor(page, content)).toBe(dark);

    await page.addInitScript(installPaintProbe);
    await scenario.reload();
    // `?settings` is in the URL: the reload reopens the dialog over the same page.
    await expect(page.getByRole('heading', { level: 1, includeHidden: true })).toHaveText(SAMPLE_HEADING);
    await expect(settingsDialog(page)).toBeVisible();
    // The theme was on <html>, resolved to a dark color-scheme, before anything was painted: before the first
    // contentful paint, in every engine.
    const painted = await firstContentfulPaint(page, browserName);
    await expect
      .poll(async () => (await page.evaluate(() => window.__themeProbe ?? [])).map((probe) => probe.at))
      .toEqual(expect.arrayContaining(['theme-set', 'first-frame', 'dom-content-loaded']));
    const probes = await page.evaluate(() => window.__themeProbe ?? []);
    const themeSet = probes.find((probe) => probe.at === 'theme-set');
    // (Its color-scheme is not read here: the stylesheet that maps the theme to it can still be loading. It blocks
    // the first paint, so what is painted resolves it with the theme already on <html>.)
    expect(themeSet?.theme).toBe('dark');
    if (painted !== null) {
      expect(themeSet?.time, 'the theme is set before the first contentful paint').toBeLessThanOrEqual(painted);
    }
    expect(probes.find((probe) => probe.at === 'dom-content-loaded')).toMatchObject({
      theme: 'dark',
      colorScheme: 'dark',
    });
    // And in Chromium, whose first frame callback comes with its first rendering: the theme is there by then.
    // (Firefox runs frame callbacks while the parser still waits on the boot script, before anything is painted.)
    if (browserName === 'chromium') {
      expect(probes.find((probe) => probe.at === 'first-frame')).toMatchObject({ theme: 'dark', colorScheme: 'dark' });
    }
    // Still dark after the app booted (the ThemeController agrees with theme-boot).
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(await shellColors(page)).toEqual(darkShell);
    await expect(
      page
        .getByRole('group', { name: en.settings.appearance.theme.label })
        .getByRole('button', { name: en.settings.appearance.theme.dark }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  test('the theme control is keyboard operable', async ({ page, scenario }) => {
    await scenario.goto(SAMPLE_PAGE);
    await openSettings(page, 'appearance');
    const group = page.getByRole('group', { name: en.settings.appearance.theme.label });
    const dark = group.getByRole('button', { name: en.settings.appearance.theme.dark });
    await dark.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(dark).toBeFocused();
  });
});

test.describe('theme preference (OS dark)', () => {
  test.use({ colorScheme: 'dark' });

  test('System removes data-theme and follows the OS scheme', async ({ page, scenario }) => {
    await scenario.goto(SAMPLE_PAGE);
    await reapplyScheme(page, 'dark');
    await openSettings(page, 'appearance');
    await chooseTheme(page, en.settings.appearance.theme.light);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    expect(await shellColors(page)).toEqual(await expectedShellColors(page, 'light'));

    await chooseTheme(page, en.settings.appearance.theme.system);
    await expect(page.locator('html')).not.toHaveAttribute('data-theme');
    expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEYS.theme)).toBe('system');
    expect(await shellColors(page)).toEqual(await expectedShellColors(page, 'dark'));
    // Each theme-color meta is back to its own scheme's color.
    const [lightMeta, darkMeta] = await themeColorContents(page);
    expect(await computedColor(page, lightMeta ?? '')).toBe(await computedColor(page, brand.color.bg.light));
    expect(await computedColor(page, darkMeta ?? '')).toBe(await computedColor(page, brand.color.bg.dark));

    await page.emulateMedia({ colorScheme: 'light' });
    await expect.poll(() => shellColors(page)).toEqual(await expectedShellColors(page, 'light'));
  });
});
