/**
 * Languages end to end (config/locales.ts, capability `i18n.languagePicker`): Settings › Language switches the app
 * to German after a reload — the catalog (tab names), `<html lang>`, and Intl formatting (a date in the plan
 * section) — and the choice survives the next load; Arabic (dev and e2e builds) mirrors the layout right to left
 * with nothing spilling sideways, and passes axe.
 */
import type { Page } from '@playwright/test';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { ar } from '../../../src/copy/ar/index.ts';
import { de } from '../../../src/copy/de/index.ts';
import { USAGE_RESETS_AT } from '../../../src/mocks/billing.mock.ts';
import { expect, test } from '../fixtures.ts';
import { en, fill, isCompact, SAMPLE_PAGE, settingsDialog, settingsQuery } from './support.ts';

/**
 * A tab's title in German. German may be `partial` (config/locales.ts): a tab added since its last translation pass
 * has no German title yet, and the app shows the English one, as here.
 */
const germanTitle = (page: keyof typeof en.shell.routes): string =>
  (de.shell.routes as Partial<Record<keyof typeof en.shell.routes, string>>)[page] ?? en.shell.routes[page];

test.skip(!CAPABILITIES.i18n.languagePicker, 'the language picker is switched off in config/locales.ts');

async function chooseLanguage(page: Page, value: 'de' | 'ar'): Promise<void> {
  const dialog = settingsDialog(page);
  const picker = dialog.getByRole('combobox', { name: en.platform.language.label });
  await picker.scrollIntoViewIfNeeded();
  // The app reloads itself in the new language (each test then waits for something only the reloaded page has).
  await picker.selectOption(value);
}

test.describe('languages', () => {
  test('German: the catalog, <html lang> and Intl dates follow; the choice is kept', async ({ page, scenario }) => {
    await scenario.goto(SAMPLE_PAGE, null, settingsQuery('appearance'));
    await chooseLanguage(page, 'de');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de-DE');
    await expect(page.getByRole('navigation', { name: de.shell.primaryNav, includeHidden: true })).toBeAttached();
    // (Behind the full-screen dialog on phones.)
    await expect(page.getByRole('heading', { level: 1, includeHidden: true })).toHaveText(germanTitle(SAMPLE_PAGE));

    // The plan section's renewal date, written the German way.
    if (CAPABILITIES.billing.enabled) {
      const date = await page.evaluate(
        (iso) => new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium' }).format(new Date(iso)),
        USAGE_RESETS_AT,
      );
      const dialog = page.getByRole('dialog', { name: de.shell.routes.settings });
      await expect(dialog.getByText(fill(de.billing.settings.plan.renews, { date }))).toBeVisible();
    }

    await scenario.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'de-DE');
  });

  test('Arabic: right to left, nothing spills sideways, axe passes', async ({ page, scenario, a11y }) => {
    await scenario.goto(SAMPLE_PAGE, null, settingsQuery('appearance'));
    await chooseLanguage(page, 'ar');
    // The reloaded page, not just its <html>: main() sets lang and dir before the app has rendered anything, and an
    // Escape pressed then is lost (the reloaded app then reopens Settings from the URL, over the navigation). The
    // dialog's Arabic title exists only once the new document has rendered it.
    const settings = page.getByRole('dialog', { name: ar.shell.routes.settings });
    await expect(settings).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    // Escape reaches it once its effects have run (the dismiss listener with the focus move): focus inside it says so.
    await expect(settings.and(page.locator(':focus-within'))).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(settings).toBeHidden();
    const nav = page.getByRole('navigation', { name: ar.shell.primaryNav });
    await expect(nav).toBeVisible();
    if (!(await isCompact(page))) {
      // The rail sits at the inline start: the right edge in a right-to-left page.
      const box = await nav.boundingBox();
      const width = page.viewportSize()?.width ?? 0;
      expect(box !== null && box.x > width / 2).toBe(true);
    }
    const overflow = await page.evaluate(() => {
      const root = document.scrollingElement ?? document.documentElement;
      return root.scrollWidth - root.clientWidth;
    });
    expect(overflow).toBeLessThanOrEqual(0);
    await a11y.expectNoViolations();
  });
});
