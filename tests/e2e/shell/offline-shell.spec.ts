/**
 * The offline shell (capability `offline.shellCache`, default off; src/platform/shell-cache). The e2e build always
 * carries /sw.js and `?shellCache` turns the shell on for one page load, so these run whatever the switch says:
 * with it on, the app registers the worker; offline, a reload still renders the shell from the cache; loaded without
 * it (the switch off), the app unregisters the worker and deletes its caches. Chromium: the worker's own requests
 * are under the context's offline emulation there (checked below, not assumed).
 */
import type { Page } from '@playwright/test';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { expect, test } from '../fixtures.ts';
import { en, pageHeading, SAMPLE_PAGE } from './support.ts';

const SHELL_CACHE = { shellCache: '' };

/** The state of the page's service worker for '/' (null: none registered). */
const workerState = (page: Page): Promise<string | null> =>
  page.evaluate(async () => (await navigator.serviceWorker.getRegistration('/'))?.active?.state ?? null);

const shellCaches = (page: Page): Promise<string[]> =>
  page.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith('app-shell-')));

test.describe('offline shell', () => {
  test.skip(
    ({ browserName }) => browserName === 'firefox',
    "the cache is the service worker's, and Playwright's Firefox never lets one control the page",
  );

  test('turned on, the app opens offline from the cache @skip-variants', async ({
    page,
    context,
    scenario,
    browserName,
  }) => {
    await scenario.goto(SAMPLE_PAGE, undefined, SHELL_CACHE);
    // Activated = installed = the shell is precached.
    await expect.poll(() => workerState(page)).toBe('activated');
    expect(await shellCaches(page)).toHaveLength(1);

    // The precache above is checked in WebKit too; going offline is not: Playwright's WebKit fails the reload itself
    // ("internal error") under its offline emulation, before the service worker is asked for the page.
    test.skip(
      browserName === 'webkit',
      "Playwright's WebKit offline emulation fails a navigation before the service worker can answer it",
    );
    await context.setOffline(true);
    // The worker's own requests are offline too (a miss it fetches fails), so what renders next is the cache's.
    const probe = await page.evaluate(() =>
      fetch('/assets/not-in-any-cache.js').then(
        () => 'network',
        () => 'offline',
      ),
    );
    expect(probe).toBe('offline');
    await scenario.reload();
    await expect(page.getByRole('navigation', { name: en.shell.primaryNav })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(pageHeading(SAMPLE_PAGE));
    await context.setOffline(false);
  });

  test('turned off, an earlier registration and its caches are removed @skip-variants', async ({ page, scenario }) => {
    test.skip(CAPABILITIES.offline.shellCache, 'the switch is on in config/capabilities.ts: nothing to remove');
    await scenario.goto(SAMPLE_PAGE, undefined, SHELL_CACHE);
    await expect.poll(() => workerState(page)).toBe('activated');
    // The next load without the override is a build with the switch off: it unregisters the worker.
    await scenario.goto(SAMPLE_PAGE);
    await expect.poll(() => workerState(page)).toBeNull();
    // That page was still controlled by the worker (it may cache what that page loads until it unloads); the load
    // after it is not, and nothing of the shell is left.
    await scenario.goto(SAMPLE_PAGE);
    expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
    await expect.poll(() => shellCaches(page)).toEqual([]);
  });
});
