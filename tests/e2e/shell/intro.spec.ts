/**
 * The app's intro (capability `mascot.intro`; `?intro` plays it in the e2e build): the mark's splash covers the
 * shell and fades, then the splash is gone and the page is whole and accessible. Any key skips it at once; pointer
 * input reaches the shell while it fades; reduced motion fades too; and the splash is the page colour of the scheme
 * in force (no flash in dark mode).
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { Page } from '@playwright/test';
import { endpoint } from '../../harness/scenario.ts';
import { expect, test } from '../fixtures.ts';
import { featureEnabled, SAMPLE_PAGE } from './support.ts';

test.skip(CAPABILITIES.mascot.intro === 'off', 'the intro is switched off in config/capabilities.ts');

const INTRO = { intro: '' };
const splash = '[data-ui="intro-splash"]';

/**
 * The splash holds until the first page has loaded (the router, then PageFallback's and the page's own holds), which
 * a loaded engine takes a while to do (WebKit on ci-a: 5.9 s); the timings below are counted from the take-off, when
 * the sequence leaves its `splash` phase, not from the navigation.
 */
async function tookOff(page: Page): Promise<void> {
  await expect(page.locator('[data-ui="intro-sequence"]')).not.toHaveAttribute('data-phase', 'splash');
}

test.describe('intro', () => {
  test('plays over the shell and gets out of the way', async ({ page, scenario, a11y, dataUi }) => {
    await scenario.goto(SAMPLE_PAGE, null, INTRO);
    await expect(page.locator('[data-ui="intro-sequence"]')).toHaveCount(1);
    // The shell is in place under the splash from the first frame.
    await expect(page.getByRole('heading', { level: 1 })).toBeAttached();
    await tookOff(page);
    await expect(page.locator(splash)).toHaveCount(0, { timeout: 5_000 });
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await a11y.expectNoViolations();
    await dataUi.expectAllStamped();
  });

  // Not on the variant projects: a short page or zoomed text leaves the welcome's wordmark out (Welcome's `short`),
  // so there is nowhere to land; the intro's other tests run there. With a slow history the welcome is drawn well
  // after the router is ready: the page holds the fade until it is there (useIntroHold).
  for (const [name, mocks] of [
    ['', null],
    [', even when the list is slow', endpoint('listConversations', 'slow')],
  ] as const) {
    test(`hands over to the chat welcome’s wordmark: hidden under the splash, there once it has gone${name} @skip-variants`, async ({
      page,
      scenario,
    }) => {
      test.skip(!featureEnabled('chat'), 'needs the chat tab');
      // New chat's welcome is where the wordmark is (an empty chat on sessions shows the one chat's own empty state).
      // On phones /chat is the list: the welcome comes only after New chat is pressed, which the splash is over by.
      await scenario.goto('chat', mocks, INTRO);
      test.skip(
        (await page.locator('html').getAttribute('data-layout')) === 'compact',
        'a phone opens /chat on the list: the welcome is not there under the splash',
      );
      const landing = page.locator('[data-ui="intro-landing"]');
      await expect(page.locator(splash)).toHaveCount(1);
      // Hidden under the splash: 'waiting', or already 'landing', which only a mark that waited under it reaches
      // (IntroLanding's `waited`). The fade is about 200 ms and starts as soon as a slow history's welcome is drawn,
      // so 'waiting' alone can be gone before it is read (2026-11-19, the slow variant).
      await expect(landing).toHaveAttribute('data-state', /^(?:waiting|landing)$/);
      await tookOff(page);
      await expect(page.locator(splash)).toHaveCount(0, { timeout: 5_000 });
      await expect(landing).toHaveAttribute('data-state', 'landing');
      await expect(landing).toBeVisible();
    });
  }

  test('any key skips it at once', async ({ page, scenario }) => {
    await scenario.goto(SAMPLE_PAGE, null, INTRO);
    await page.keyboard.press('Shift');
    await expect(page.locator(splash)).toHaveCount(0, { timeout: 500 });
  });

  test('takes the user’s first press: the shell under it answers', async ({ page, scenario }) => {
    await scenario.goto(SAMPLE_PAGE, null, INTRO);
    await page.mouse.click(5, 5);
    await expect(page.locator(splash)).toHaveCount(0, { timeout: 500 });
  });

  test.describe('reduced motion', () => {
    test.use({ reducedMotion: 'reduce' });
    test('fades away quickly', async ({ page, scenario }) => {
      await scenario.goto(SAMPLE_PAGE, null, INTRO);
      await tookOff(page);
      await expect(page.locator(splash)).toHaveCount(0, { timeout: 2_000 });
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    });
  });

  test.describe('dark', () => {
    test.use({ colorScheme: 'dark' });
    test('the splash is the dark page colour (nothing flashes as it fades)', async ({ page, scenario }) => {
      await scenario.goto(SAMPLE_PAGE, null, INTRO);
      const colours = await page.evaluate(() => {
        const backdrop = document.querySelector('[data-ui="intro-splash"]');
        const probe = document.createElement('div');
        probe.style.setProperty('background', 'var(--color-bg)');
        document.body.append(probe);
        const page = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return { backdrop: backdrop === null ? null : getComputedStyle(backdrop).backgroundColor, page };
      });
      expect(colours.backdrop).toBe(colours.page);
      await expect(page.locator(splash)).toHaveCount(0, { timeout: 5_000 });
    });
  });
});
