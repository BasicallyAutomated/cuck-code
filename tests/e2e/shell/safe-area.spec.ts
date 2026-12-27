/**
 * Safe areas (index.html opts into `viewport-fit=cover`): with the device's insets emulated through CDP
 * (Chromium only), the frame keeps page content out of them — the title below the status bar / Dynamic
 * Island (top) and controls clear of the landscape sensor housing (inline end), with the rail padding the
 * inline-start inset. Insets are read back through env() so the test checks what the engine applied.
 */
import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures.ts';
import { en, openSettings, profileControl, SAMPLE_HEADING, SAMPLE_PAGE } from './support.ts';

interface Insets {
  readonly top?: number;
  readonly right?: number;
  readonly bottom?: number;
  readonly left?: number;
}

async function emulateDevice(page: Page, viewport: { width: number; height: number }, insets: Insets): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
  await page.setViewportSize(viewport);
}

/** env(safe-area-inset-<side>) as the engine resolves it, in px. */
function inset(page: Page, side: 'top' | 'right' | 'left'): Promise<number> {
  return page.evaluate((name) => {
    const probe = document.createElement('div');
    probe.style.position = 'fixed';
    probe.style.width = `env(safe-area-inset-${name}, 0px)`;
    document.body.append(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return width;
  }, side);
}

/** Right edges of the page title and every visible control in the page content (header actions included). */
function contentRightEdges(page: Page): Promise<{ readonly what: string; readonly right: number }[]> {
  return page.locator('main').evaluate((main) =>
    [...main.querySelectorAll<HTMLElement>('h1, button, [role="switch"], [role="checkbox"], select, a[href]')]
      .filter((element) => element.checkVisibility())
      .map((element) => ({
        what: `${element.tagName.toLowerCase()} "${(element.getAttribute('aria-label') ?? element.textContent).trim().slice(0, 30)}"`,
        right: element.getBoundingClientRect().right,
      })),
  );
}

test.describe('safe areas', { tag: '@skip-variants' }, () => {
  test.beforeEach(({ browserName }) => {
    test.skip(browserName !== 'chromium', 'safe-area insets are emulated through CDP');
  });

  test('portrait: the page title sits below the top inset', async ({ page, scenario }) => {
    await emulateDevice(page, { width: 393, height: 852 }, { top: 59, bottom: 34 });
    await scenario.goto(SAMPLE_PAGE);
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading).toHaveText(SAMPLE_HEADING);
    expect(await inset(page, 'top')).toBe(59);
    const box = await heading.boundingBox();
    expect(box?.y ?? 0).toBeGreaterThanOrEqual(59);
    // The profile picture in the header (compact) clears the top inset too, and so does the full-screen settings
    // dialog it opens: its title and Close button sit below the status bar.
    expect((await profileControl(page).boundingBox())?.y ?? 0).toBeGreaterThanOrEqual(59);
    const dialog = await openSettings(page);
    for (const part of [
      dialog.getByRole('heading', { level: 2, name: en.shell.routes.settings }),
      dialog.getByRole('button', { name: en.ui.dialog.close }),
    ]) {
      expect((await part.boundingBox())?.y ?? 0, await part.innerText()).toBeGreaterThanOrEqual(59);
    }
  });

  test('landscape: controls end before the inline-end inset, and the rail clears the inline-start one', async ({
    page,
    scenario,
  }) => {
    await emulateDevice(page, { width: 852, height: 393 }, { right: 59, bottom: 21 });
    // Any page with content and controls (the sample page, populated), once nothing in it is still loading.
    await scenario.goto(SAMPLE_PAGE, 'populated');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(SAMPLE_HEADING);
    await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
    expect(await inset(page, 'right')).toBe(59);
    const safeEdge = 852 - 59;
    for (const { what, right } of await contentRightEdges(page))
      expect(right, what).toBeLessThanOrEqual(safeEdge + 0.5);

    // Turned the other way: the notch is at the inline start, where the rail is.
    await emulateDevice(page, { width: 852, height: 393 }, { left: 59, bottom: 21 });
    await expect.poll(() => inset(page, 'left')).toBe(59);
    // Every rail destination and the profile picture at its foot.
    const nav = page.getByRole('navigation', { name: en.shell.primaryNav });
    for (const item of [...(await nav.getByRole('link').all()), profileControl(page)]) {
      const box = await item.boundingBox();
      expect(box?.x ?? 0, await item.innerText()).toBeGreaterThanOrEqual(59);
    }
  });
});
