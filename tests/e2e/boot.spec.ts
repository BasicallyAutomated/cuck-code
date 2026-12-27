/**
 * Boot smoke on the `--mode e2e` build served by `vite preview` with the real security headers.
 * Runs in every project (engines, devices, fallbacks, 320×256, 200% text).
 */
import { CACHE_IMMUTABLE, CACHE_REVALIDATE } from '../../config/web-cache.ts';
import { brand, expectedLayout } from './brand.ts';
import { expect, test } from './fixtures.ts';

// Phase-1 stubs throw this until the API (S2) and markdown (S3) slices replace them. Detecting the
// exact stub message keeps the spec honest: it turns into a real assertion the moment they land.
const PHASE1_STUB_ERROR = /implemented by slice S\d/;

test.describe('boot', () => {
  test('serves the branded document shell with the security headers', async ({ page, scenario }) => {
    const response = await page.request.get(scenario.url('root'));
    expect(response.ok()).toBe(true);
    // Guards the premise of every CSP assertion: preview really sends the policy (not a meta tag).
    expect(response.headers()['content-security-policy']).toContain("script-src 'self'");

    // Parse the served markup in the browser (decodes entities exactly like the real document).
    const served = await page.evaluate(
      (markup) => {
        const doc = new DOMParser().parseFromString(markup, 'text/html');
        return {
          title: doc.title,
          lang: doc.documentElement.lang,
          inlineScripts: [...doc.scripts].filter((script) => !script.src).length,
          inlineStyles: doc.querySelectorAll('style').length,
        };
      },
      await response.text(),
    );
    expect(served.title).toBe(brand.app.name);
    expect(served.lang).toBe(brand.app.locale);
    expect(served, 'index.html must stay free of inline <script>/<style> (one CSP for web + Tauri)').toMatchObject({
      inlineScripts: 0,
      inlineStyles: 0,
    });
  });

  test('serves hashed assets as immutable and everything at a fixed name as no-cache @skip-variants', async ({
    page,
    scenario,
  }) => {
    const cacheControl = async (url: string): Promise<string | undefined> => {
      const response = await page.request.get(url);
      expect(response.ok(), url).toBe(true);
      return response.headers()['cache-control'];
    };
    const html = await (await page.request.get(scenario.url('root'))).text();
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1] ?? '');
    // The entry, its stylesheet, the theme-boot and route-preload scripts, the fonts and the icon.
    expect(assets.length).toBeGreaterThanOrEqual(5);
    for (const asset of assets) expect(await cacheControl(asset), asset).toBe(CACHE_IMMUTABLE);
    for (const url of ['/', scenario.url('chat'), '/index.html', '/manifest.webmanifest']) {
      expect(await cacheControl(url), url).toBe(CACHE_REVALIDATE);
    }
  });

  test('reports Web Vitals through the platform log hook when the page goes away @skip-variants', async ({
    page,
    scenario,
  }) => {
    const lines: string[] = [];
    page.on('console', (message) => {
      if (message.text().startsWith('web-vital ')) lines.push(message.text());
    });
    await scenario.goto('root');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // Each metric is checked where the engine measures it: TTFB everywhere (navigation timing), LCP and CLS where
    // the engine has their entry types (LCP: Chromium and Firefox; CLS: Chromium). Elsewhere they stay unreported.
    const entryTypes = await page.evaluate(() => [...PerformanceObserver.supportedEntryTypes]);
    const measuresLcp = entryTypes.includes('largest-contentful-paint');
    const measuresCls = entryTypes.includes('layout-shift');
    // TTFB is known at once (the observers start after the first commit, from a lazy chunk: on a busy machine that
    // can take a while, so the wait is long; it returns as soon as the line is there).
    await expect
      .poll(() => lines.some((line) => line.startsWith('web-vital name=TTFB ')), { timeout: 20_000 })
      .toBe(true);
    // A visible heading is not yet a painted one: wait until the browser has an LCP candidate, or the page could
    // go away before there is anything to report (a busy machine paints late).
    if (measuresLcp) {
      await expect
        .poll(
          () =>
            page.evaluate(
              () =>
                new Promise<boolean>((resolve) => {
                  const observer = new PerformanceObserver((list) => {
                    observer.disconnect();
                    resolve(list.getEntries().length > 0);
                  });
                  observer.observe({ type: 'largest-contentful-paint', buffered: true });
                  setTimeout(() => {
                    observer.disconnect();
                    resolve(false);
                  }, 250);
                }),
            ),
          { timeout: 20_000 },
        )
        .toBe(true);
    }
    // Leaving the page (pagehide, as on a tab close) makes LCP and CLS final.
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
    if (measuresLcp) {
      await expect.poll(() => lines.some((line) => line.startsWith('web-vital name=LCP '))).toBe(true);
    }
    if (measuresCls) {
      await expect
        .poll(() => lines.find((line) => line.startsWith('web-vital name=CLS ')))
        .toMatch(/^web-vital name=CLS value=[\d.]+ rating=(good|needs-improvement|poor)$/);
    }
  });

  test('theme-boot runs before the app and sets the layout', async ({ page, scenario }) => {
    await scenario.goto('root');
    const html = page.locator('html');
    await expect(html).toHaveAttribute('lang', brand.app.locale);
    const width = page.viewportSize()?.width ?? 0;
    // The breakpoints follow the text size (the text-200 projects double the root font size).
    const scale = await html.evaluate((root) => Number.parseFloat(getComputedStyle(root).fontSize) / 16);
    await expect(html).toHaveAttribute('data-layout', expectedLayout(width, scale));
    // The page title may gain a "{page} – " prefix once routing runs; the brand name must remain.
    expect(await page.title()).toContain(brand.app.name);
  });

  test('boots on / without console errors or CSP violations', async ({
    page,
    scenario,
    consoleErrors,
    cspViolations,
  }) => {
    await scenario.goto('root');
    // Booted = the first commit rendered something, or main() gave up and revealed the boot error.
    await page.waitForFunction(
      () =>
        (document.getElementById('root')?.childElementCount ?? 0) > 0 ||
        document.documentElement.dataset['bootError'] === 'true',
    );

    const errors = await consoleErrors.list();
    test.fixme(
      errors.some((error) => PHASE1_STUB_ERROR.test(error)),
      'Phase-1 stubs: createApiClient/createMarkdownClient throw until slices S2/S3 land (self-clearing check).',
    );
    expect(errors).toEqual([]);
    await expect(page.locator('html')).not.toHaveAttribute('data-boot-error');
    await expect(page.locator('#root')).not.toBeEmpty();
    // Late fonts, lazy chunks and workers report after the first render: wait for them (teardown re-checks).
    await cspViolations.settle();
    expect(cspViolations.list()).toEqual([]);
  });
});
