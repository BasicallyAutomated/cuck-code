/**
 * Site smoke test against the built site (`vite preview`): the landing page loads with no console or CSP errors and
 * is axe-clean in light and dark, the theme toggle switches and remembers, the docs search finds a known page, and
 * an unknown URL answers with the 404 page.
 */
import { expect, test, type Page } from '@playwright/test';
import { formatA11yViolations, scanA11y } from '../../tests/harness/a11y.ts';
import { siteCopy } from '../copy/en.ts';

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

async function expectAxeClean(page: Page): Promise<void> {
  const violations = await scanA11y(page);
  expect(violations, formatA11yViolations(violations)).toEqual([]);
}

for (const scheme of ['light', 'dark'] as const) {
  test(`landing page loads and is accessible (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const errors = collectErrors(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: siteCopy.hero.title })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: siteCopy.features.title })).toBeVisible();
    await expectAxeClean(page);
    // Scroll through, so the lazy screenshots load too, then scan again.
    await page.locator('#download').scrollIntoViewIfNeeded();
    await expectAxeClean(page);
    expect(errors).toEqual([]);
  });

  test(`a docs page and the API reference are accessible (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const errors = collectErrors(page);
    await page.goto('/docs/export/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Export your conversations and documents');
    await expectAxeClean(page);
    await page.goto('/docs/api/chat/');
    await expectAxeClean(page);
    expect(errors).toEqual([]);
  });
}

test('the theme toggle switches the theme and remembers it', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  const toggle = page.getByRole('button', { name: siteCopy.theme.toDark });
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('button', { name: siteCopy.theme.toLight })).toBeVisible();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('the docs search finds a known page', async ({ page }) => {
  await page.goto('/docs/');
  const field = page.getByRole('searchbox', { name: siteCopy.docs.search.label });
  await field.fill('pdf export');
  await field.press('Enter');
  await expect(page).toHaveURL(/\/docs\/search\/\?q=pdf\+export/);
  await expect(page.getByRole('status')).toContainText(/result/);
  const first = page
    .locator('[data-search-list]')
    .getByRole('link', { name: 'Export your conversations and documents' });
  await expect(first).toBeVisible();
  await first.click();
  await expect(page).toHaveURL(/\/docs\/export\/$/);
});

test('an unknown URL answers with the 404 page', async ({ page }) => {
  const response = await page.goto('/no-such-page/');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1, name: siteCopy.notFound.title })).toBeVisible();
});
