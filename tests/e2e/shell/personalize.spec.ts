/**
 * Personalisation end to end (capability group `personalize`): a theme choice applies at once, persists and is in
 * place before the first paint after a reload; reduced motion stops the animations (and "Full" keeps them even when
 * the OS asks for less); every tab and the settings dialog hold at the largest text size; axe passes in light, dark
 * and high contrast.
 */
import type { Page } from '@playwright/test';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { TEXT_SIZES } from '../../../config/personalize.ts';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { expect, test } from '../fixtures.ts';
import { reflowProblems } from '../reflow.ts';
import {
  en,
  firstContentfulPaint,
  NAV_ORDER,
  openSettings,
  SAMPLE_PAGE,
  SETTINGS_QUERY,
  settingsDialog,
} from './support.ts';

const LARGEST = TEXT_SIZES[TEXT_SIZES.length - 1]?.id ?? 'default';

/** The device's stored choices before the app starts (what theme-boot reads), stamped by the page's (e2e) clock. */
async function storeChoices(page: Page, choices: Readonly<Record<string, unknown>>): Promise<void> {
  await page.addInitScript(
    ({ key, value }) => {
      localStorage.setItem(key, JSON.stringify({ ...value, changedAt: new Date().toISOString() }));
    },
    { key: STORAGE_KEYS.personalize, value: choices },
  );
}

declare global {
  interface Window {
    __brandThemeAtFirstFrame?: string | null;
    /** When (performance.now()) the theme attribute was first on <html>. */
    __brandThemeSetAt?: number;
  }
}

test.describe('themes', () => {
  test.skip(!CAPABILITIES.personalize.themes, 'the theme picker is switched off');

  test('a chosen theme applies at once, persists, and is painted from the first frame', async ({
    page,
    scenario,
    browserName,
  }) => {
    await scenario.goto(SAMPLE_PAGE);
    await openSettings(page, 'appearance');
    const picker = settingsDialog(page).getByRole('radiogroup', { name: en.personalize.themes.label });
    const dusk = picker.getByRole('radio', { name: en.personalize.themes.names.dusk });
    test.skip((await dusk.count()) === 0, 'the brand offers no "dusk" theme');
    const before = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await dusk.click();
    await expect(dusk).toBeChecked();
    await expect(page.locator('html')).toHaveAttribute('data-brand-theme', 'dusk');
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe(before);

    await page.addInitScript(() => {
      // Read lazily: an init script can run before the document has its <html> element.
      const note = (): void => {
        if (
          window.__brandThemeSetAt === undefined &&
          document.querySelector('html')?.hasAttribute('data-brand-theme') === true
        ) {
          window.__brandThemeSetAt = performance.now();
        }
      };
      note();
      new MutationObserver(note).observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['data-brand-theme'],
      });
      requestAnimationFrame(() => {
        window.__brandThemeAtFirstFrame = document.documentElement.getAttribute('data-brand-theme');
      });
    });
    await scenario.reload();
    await expect(page.locator('html')).toHaveAttribute('data-brand-theme', 'dusk');
    // The theme was on <html> before anything was painted: before the first contentful paint, in every engine.
    const painted = await firstContentfulPaint(page, browserName);
    if (painted !== null) {
      const setAt = await page.evaluate(() => window.__brandThemeSetAt ?? Number.POSITIVE_INFINITY);
      expect(setAt, 'the theme attribute is set before the first contentful paint').toBeLessThanOrEqual(painted);
    }
    // And in Chromium, whose first frame callback comes with its first rendering: the theme is there by then.
    // (Firefox runs frame callbacks while the parser still waits on the boot script, before anything is painted.)
    if (browserName === 'chromium') {
      await expect.poll(() => page.evaluate(() => window.__brandThemeAtFirstFrame)).toBe('dusk');
    }
  });
});

test.describe('accessibility settings', () => {
  test.skip(!CAPABILITIES.personalize.accessibility, 'the accessibility settings are switched off');

  test('reduce motion stops the animations; Full keeps them even when the OS asks for less', async ({
    page,
    scenario,
  }) => {
    await scenario.goto(SAMPLE_PAGE);
    await openSettings(page, 'appearance');
    const motion = settingsDialog(page).getByRole('group', { name: en.personalize.accessibility.motion.label });
    const duration = () =>
      page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--duration-slow').trim());
    expect(await duration()).not.toMatch(/^0(ms|s)$/);

    await motion.getByRole('button', { name: en.personalize.accessibility.motion.reduce }).click();
    await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'true');
    expect(await duration()).toMatch(/^0(ms|s)$/);
    // Nothing still moving: every running animation has no length, or only breathes (opacity).
    const moving = await page.evaluate(
      () =>
        document
          .getAnimations()
          .filter((animation) => {
            const timing = animation.effect?.getComputedTiming();
            return (
              animation.playState === 'running' && (timing?.duration ?? 0) !== 0 && timing?.iterations === Infinity
            );
          })
          .filter((animation) => {
            const keyframes = animation.effect instanceof KeyframeEffect ? animation.effect.getKeyframes() : [];
            return keyframes.some((frame) =>
              Object.keys(frame).some((key) => ['transform', 'translate', 'scale', 'rotate'].includes(key)),
            );
          }).length,
    );
    expect(moving).toBe(0);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await motion.getByRole('button', { name: en.personalize.accessibility.motion.full }).click();
    await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'false');
    expect(await duration()).not.toMatch(/^0(ms|s)$/);

    await motion.getByRole('button', { name: en.personalize.accessibility.motion.system }).click();
    await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'true');
    await expect(settingsDialog(page).getByText(en.personalize.accessibility.motion.systemReduces)).toBeVisible();
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`axe: settings with the accessibility section in ${scheme}, then in high contrast`, async ({
      page,
      scenario,
      a11y,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await scenario.goto(SAMPLE_PAGE, null, SETTINGS_QUERY);
      const section = settingsDialog(page).getByRole('region', { name: en.personalize.accessibility.title });
      await expect(section).toBeVisible();
      await a11y.expectNoViolations();
      await section
        .getByRole('group', { name: en.personalize.accessibility.contrast.label })
        .getByRole('button', { name: en.personalize.accessibility.contrast.more })
        .click();
      await expect(page.locator('html')).toHaveAttribute('data-high-contrast', 'true');
      await a11y.expectNoViolations();
    });
  }

  // The app's largest text size at the default window: the variant projects scale text and shrink the window
  // themselves (reflow.ts holds every page there), and stacking both is beyond what any setting asks.
  test.describe(`text size ${LARGEST}: every tab and the settings dialog hold @skip-variants`, () => {
    for (const id of NAV_ORDER) {
      test(`${id}: nothing scrolls sideways or spills out of its box`, async ({ page, scenario }) => {
        await storeChoices(page, { textSize: LARGEST, font: 'reading' });
        await scenario.goto(id);
        await expect(page.locator('html')).toHaveAttribute('data-text-size', LARGEST);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        expect(await page.evaluate(reflowProblems)).toEqual([]);
      });
    }

    test('settings: nothing scrolls sideways or spills out of its box', async ({ page, scenario }) => {
      await storeChoices(page, { textSize: LARGEST });
      await scenario.goto(SAMPLE_PAGE, null, SETTINGS_QUERY);
      await expect(
        settingsDialog(page).getByRole('region', { name: en.personalize.accessibility.title }),
      ).toBeVisible();
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      expect(await page.evaluate(reflowProblems)).toEqual([]);
    });
  });
});
