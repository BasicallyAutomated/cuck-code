/**
 * Branded scrollbars (packages/ui/src/styles/scrollbars.css) reach every scroller, in light and dark:
 *  - engines with `scrollbar-color` (the standard path): every scroll container — the gallery's
 *    ScrollAreas and code blocks, textareas, the chat timeline and sidebar, an open dialog and menu —
 *    computes `scrollbar-color: <thumb> <track>` from the brand tokens, and `scrollbar-width: thin`;
 *  - engines without it (the legacy path; in this suite only possible in an old WebKit): html carries the
 *    brand's legacy strategy for the `::-webkit-scrollbar` rules, which only apply under
 *    `@supports not (scrollbar-color: auto)`. The WebKitGTK floor is asserted natively (tests/native).
 * Colors are resolved through a probe element (CSSOM, which the CSP allows), never retyped. Playwright's
 * headless Firefox hides scrollbars with a forced `scrollbar-width: none` of its own; where a probe shows that
 * override, only the colors are checked.
 */
import type { Page } from '@playwright/test';
import { gallery as copy } from '../../src/copy/en/gallery.ts';
import { MOCK_CONVERSATION_IDS } from '../../src/mocks/chat.mock.ts';
import { brand } from './brand.ts';
import { expect, test } from './fixtures.ts';
import { openGallery } from './gallery/open.ts';

interface ScrollbarStyle {
  readonly element: string;
  readonly color: string;
  readonly width: string;
}

/** In-page: the thumb/track tokens as the engine resolves colors (`rgb(…) rgba(…)`). */
function resolvedScrollbarColor(): string {
  const probe = document.createElement('div');
  document.body.append(probe);
  const resolve = (token: string): string => {
    probe.style.color = `var(${token})`;
    return getComputedStyle(probe).color;
  };
  const value = `${resolve('--color-scrollbar-thumb')} ${resolve('--color-scrollbar-track')}`;
  probe.remove();
  return value;
}

/** In-page: every scroller on the page (and in open popups) with its computed scrollbar styling. */
function scrollers(): ScrollbarStyle[] {
  const scrolls = (value: string): boolean => value === 'auto' || value === 'scroll';
  const out: ScrollbarStyle[] = [];
  const candidates = document.querySelectorAll(
    '[data-ui="scroll-area"], textarea, [role="dialog"], [role="menu"], body *',
  );
  for (const element of new Set(candidates)) {
    const style = getComputedStyle(element);
    const isScroller =
      element.matches('[data-ui="scroll-area"], textarea, [role="dialog"], [role="menu"]') ||
      scrolls(style.overflowX) ||
      scrolls(style.overflowY);
    if (!isScroller || style.display === 'none') continue;
    const ui = element.getAttribute('data-ui');
    const role = element.getAttribute('role');
    out.push({
      element: `${element.tagName.toLowerCase()}${ui ? `[data-ui=${ui}]` : ''}${role ? `[role=${role}]` : ''}`,
      color: style.scrollbarColor,
      width: style.scrollbarWidth,
    });
  }
  return out;
}

/** In-page: whether something above author styles forces `scrollbar-width` (an inline `thin` loses to it). */
function scrollbarWidthForced(): boolean {
  const probe = document.createElement('div');
  probe.style.scrollbarWidth = 'thin';
  document.body.append(probe);
  const forced = getComputedStyle(probe).scrollbarWidth !== 'thin';
  probe.remove();
  return forced;
}

/** Emulates the OS scheme on the current document and proves it took (the expected colors are read in-page). */
async function applyScheme(page: Page, scheme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: scheme });
  expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(scheme === 'dark');
}

async function expectBranded(page: Page, what: string): Promise<void> {
  const standard = await page.evaluate(() => CSS.supports('scrollbar-color: auto'));
  if (!standard) {
    await expect(page.locator('html')).toHaveAttribute('data-scrollbars', brand.scrollbar.legacyStrategy);
    return;
  }
  const expected = await page.evaluate(resolvedScrollbarColor);
  const checkWidth = !(await page.evaluate(scrollbarWidthForced));
  const found = await page.evaluate(scrollers);
  expect(found.length, `scrollers on ${what}`).toBeGreaterThan(0);
  const wrong = found.filter((entry) => entry.color !== expected || (checkWidth && entry.width !== 'thin'));
  expect(wrong, `${what}: scrollers without scrollbar-color "${expected}" / scrollbar-width thin`).toEqual([]);
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`branded scrollbars (${scheme})`, { tag: '@skip-variants' }, () => {
    // Re-applied after each navigation as well: Firefox loses the emulation across the app's COOP boundary
    // (tests/e2e/shell/support.ts reapplyScheme).
    test.use({ colorScheme: scheme });

    test('gallery: scroll areas, code blocks, textareas, an open dialog and menu', async ({ page, scenario }) => {
      await openGallery(page, scenario);
      await applyScheme(page, scheme);
      await expectBranded(page, 'the gallery');

      // The open dialog and menu on the overlays section alone. On the whole library (a page 150,000 px tall whose
      // animated specimens repaint every frame: 5-6 frames a second in WebKit) Playwright's WebKit never found the
      // opener "stable" in 90 s, although the opener measured frame by frame in the page did not move. The check is
      // the same; the page is one section.
      const overlays = (await openGallery(page, scenario, 'overlays')).locator('[data-gallery-section="overlays"]');
      await applyScheme(page, scheme);
      for (const { opener, popup } of [
        { opener: copy.overlays.dialogOpen, popup: page.getByRole('dialog', { name: copy.overlays.dialogTitle }) },
        { opener: copy.overlays.menuLabel, popup: page.getByRole('menu', { name: copy.overlays.menuLabel }) },
      ]) {
        const open = overlays.getByRole('button', { name: opener });
        await open.scrollIntoViewIfNeeded();
        await open.click();
        await expect(popup).toBeVisible();
        await expectBranded(page, `the gallery with "${opener}" open`);
        await page.keyboard.press('Escape');
        await expect(popup).toBeHidden();
      }
    });

    test('chat: timeline, sidebar and composer', async ({ page, scenario }) => {
      await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.formatting });
      await applyScheme(page, scheme);
      // The thread's rows come after the timeline has measured them: about 1.5 s in WebKit with every core, 5.5 s
      // with 6 (the container's CPU cap, docker/playwright/run.sh PW_CPUS), past the default 5 s.
      await expect(page.locator('[role="feed"] > article').last()).toBeVisible({ timeout: 30_000 });
      await expectBranded(page, 'a chat thread');
    });
  });
}
