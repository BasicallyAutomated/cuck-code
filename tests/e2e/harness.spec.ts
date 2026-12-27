/**
 * Self-checks for the e2e fixtures and harness on static pages (independent of the app), so a broken
 * helper is reported as such instead of as a mysterious app failure. Runs in every project; checks whose
 * outcome cannot depend on what the variant projects change carry `@skip-variants` (playwright.config.ts).
 */
import type { Page } from '@playwright/test';
import { detectPlatform, readPlatformProbe } from '../../src/lib/platform-detect.ts';
import { isChromium, openCdp } from '../harness/cdp.ts';
import { createRafSampler } from '../harness/rafSampler.ts';
import { paths } from '../../src/app/route-paths.ts';
import { expect, test } from './fixtures.ts';
import { SAMPLE_PAGE } from './shell/support.ts';

const SKIP_VARIANTS = { tag: '@skip-variants' } as const;

/** The exact text WebKit logs for index.html's viewport key (tests/e2e/fixtures.ts KNOWN_ENGINE_DIAGNOSTICS). */
const WEBKIT_VIEWPORT_DIAGNOSTIC = 'Viewport argument key "interactive-widget" not recognized and ignored.';

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
}

/** Overrides what the page's navigator reports (own properties shadow the prototype getters). */
function spoofNavigator(page: Page, platform: string, userAgent: string): Promise<void> {
  return page.evaluate(
    ([nextPlatform, nextUserAgent]) => {
      Object.defineProperty(navigator, 'platform', { configurable: true, get: () => nextPlatform });
      Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => nextUserAgent });
    },
    [platform, userAgent] as const,
  );
}

test.describe('e2e harness', () => {
  test('a11y scan reports WCAG violations and passes clean markup', async ({ page, a11y }) => {
    await page.setContent(`<!doctype html><html lang="en"><head><title>t</title></head>
      <body><main><h1>ok</h1><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" /></main></body></html>`);
    const violations = await a11y.scan();
    expect(violations.map((violation) => violation.id)).toContain('image-alt');

    await page.setContent(`<!doctype html><html lang="en"><head><title>t</title></head>
      <body><main><h1>ok</h1></main></body></html>`);
    await a11y.expectNoViolations();
  });

  test('a11y scan runs under the app CSP without causing violations', async ({ a11y, scenario }) => {
    // axe is injected through the protocol, not a <script>; the auto CSP fixture proves it stays clean.
    await scenario.goto('root');
    expect(Array.isArray(await a11y.scan())).toBe(true);
  });

  test('dataUi flags unstamped buttons outside message content', SKIP_VARIANTS, async ({ page, dataUi }) => {
    await page.setContent(`<button data-ui="pressable">a</button><button>raw</button>
      <div data-message-content><button>in message</button></div>`);
    expect(await dataUi.unstamped()).toEqual([expect.stringContaining('"raw"')]);
  });

  test(
    'consoleErrors captures Error arguments and uncaught errors in every engine',
    SKIP_VARIANTS,
    async ({ page, consoleErrors }) => {
      await page.goto('data:text/html,<p>x</p>');
      await page.evaluate(() => {
        console.error(new Error('logged-boom'));
        setTimeout(() => {
          throw new Error('uncaught-boom');
        }, 0);
      });
      await expect.poll(async () => (await consoleErrors.list()).join('\n')).toContain('uncaught-boom');
      expect((await consoleErrors.list()).join('\n')).toContain('logged-boom');
    },
  );

  test(
    'consoleErrors drops only the exact known engine diagnostic, only in its engine',
    SKIP_VARIANTS,
    async ({ page, consoleErrors, browserName }) => {
      await page.goto('data:text/html,<p>x</p>');
      const other = 'Viewport argument key "other" not recognized and ignored.';
      await page.evaluate(
        (texts) => {
          for (const text of texts) console.error(text);
        },
        [WEBKIT_VIEWPORT_DIAGNOSTIC, `${WEBKIT_VIEWPORT_DIAGNOSTIC} `, other],
      );
      // Strict equality: the same words with a trailing space, or another key, are still errors everywhere.
      await expect.poll(async () => (await consoleErrors.list()).length).toBe(browserName === 'webkit' ? 2 : 3);
      const errors = await consoleErrors.list();
      expect(errors).toContain(`${WEBKIT_VIEWPORT_DIAGNOSTIC} `);
      expect(errors).toContain(other);
      if (browserName === 'webkit') expect(errors).not.toContain(WEBKIT_VIEWPORT_DIAGNOSTIC);
      else expect(errors).toContain(WEBKIT_VIEWPORT_DIAGNOSTIC);
    },
  );

  test('scenario URLs keep the grammar readable', SKIP_VARIANTS, ({ scenario }) => {
    expect(scenario.url('root')).toBe('/');
    expect(scenario.url(SAMPLE_PAGE, 'empty')).toBe(`${paths.route(SAMPLE_PAGE)}?mock=empty`);
    expect(scenario.url('chat', null, { settings: '' })).toBe('/chat?settings=');
    expect(
      scenario.url({ conversationId: 'c 1' }, { endpoints: { listMessages: { variant: 'error', page: 3 } } }),
    ).toBe('/chat/c%201?mock=listMessages:error@page3');
  });

  test(
    'scenario.goto replaces a navigation that never commits, then waits for the app',
    SKIP_VARIANTS,
    async ({ page, scenario }) => {
      // The shape of the Firefox loss scenario.goto recovers from: a document request nobody answers.
      let documents = 0;
      await page.route(`**${paths.route(SAMPLE_PAGE)}`, async (route) => {
        if (route.request().resourceType() === 'document' && ++documents === 1) return;
        await route.continue();
      });
      await scenario.goto(SAMPLE_PAGE);
      expect(documents).toBe(2);
      expect(new URL(page.url()).pathname).toBe(paths.route(SAMPLE_PAGE));
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    },
  );

  test(
    'scenario.gotoPath replaces a navigation that never commits, then waits for the app',
    SKIP_VARIANTS,
    async ({ page, scenario }) => {
      // An unknown URL (the not-found page), with the same lost first navigation as above.
      const unknown = '/this/page/does/not/exist';
      let documents = 0;
      await page.route(`**${unknown}`, async (route) => {
        if (route.request().resourceType() === 'document' && ++documents === 1) return;
        await route.continue();
      });
      await scenario.gotoPath(unknown);
      expect(documents).toBe(2);
      expect(new URL(page.url()).pathname).toBe(unknown);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      // Only same-origin paths: anything else would leave the app (and its baseURL) silently.
      await expect(scenario.gotoPath('https://example.com/')).rejects.toThrow(/starting with '\/'/);
      await expect(scenario.gotoPath('//example.com/')).rejects.toThrow(/starting with '\/'/);
    },
  );

  test(
    'scenario.reload replaces a reload that never commits, runs new init scripts, then waits for the app',
    SKIP_VARIANTS,
    async ({ page, scenario }) => {
      await scenario.goto(SAMPLE_PAGE);
      let documents = 0;
      await page.route(`**${paths.route(SAMPLE_PAGE)}`, async (route) => {
        if (route.request().resourceType() === 'document' && ++documents === 1) return;
        await route.continue();
      });
      // What a persistence spec does: an init script for the next document, then reload.
      await page.addInitScript(() => {
        (window as unknown as { __reloaded?: boolean }).__reloaded = true;
      });
      await scenario.reload();
      expect(documents).toBe(2);
      expect(await page.evaluate(() => (window as unknown as { __reloaded?: boolean }).__reloaded)).toBe(true);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    },
  );

  test(
    'focus sampler: passes a flow that keeps focus, fails one that drops it for a frame',
    SKIP_VARIANTS,
    async ({ page, focus }) => {
      await page.setContent('<button id="a">First</button><button id="b">Second</button>');
      // Warm-up: a fresh headless page may not tick rAF right away.
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const frames = (count: number): Promise<void> =>
        page.evaluate(
          (n) =>
            new Promise<void>((resolve) => {
              const step = (left: number): void => {
                if (left === 0) resolve();
                else
                  requestAnimationFrame(() => {
                    step(left - 1);
                  });
              };
              step(n);
            }),
          count,
        );
      await page.locator('#a').focus();

      // Focus moves straight from one element to the next: never on <body>, and the flow's result comes back.
      const result = await focus.neverOnBody(async () => {
        await frames(3);
        await page.locator('#b').focus();
        await frames(3);
        return 'done';
      });
      expect(result).toBe('done');

      // The focused element goes away (a parked row, a closed drawer) and focus is only put back later.
      const dropped = async (): Promise<void> => {
        await page.evaluate(() => document.activeElement?.remove());
        await frames(3);
        await page.evaluate(() => {
          const next = document.createElement('button');
          next.textContent = 'Back';
          document.body.append(next);
          next.focus();
        });
        await frames(2);
      };
      const { report } = await focus.sample(dropped);
      expect(report.onBody).toBeGreaterThan(0);
      expect(report.trail).toEqual(['button[Second]', 'body', 'button[Back]']);
      await expect(focus.neverOnBody(dropped)).rejects.toThrow(/focus was on <body> on \d+ of \d+ frames/);
    },
  );

  test(
    'shortcuts resolve Mod the way the app does, not by user agent',
    SKIP_VARIANTS,
    async ({ page, shortcuts, scenario }) => {
      await page.setContent('<p>keys</p>');
      // No app on this page: the fixture must fall back to the app's own detector.
      const native = detectPlatform(await page.evaluate(readPlatformProbe)).modKey === 'meta' ? 'Meta' : 'Control';
      expect(await shortcuts.resolve('Mod+Shift+K')).toBe(`${native}+Shift+K`);
      expect(await shortcuts.resolve('Escape')).toBe('Escape');

      // Where platform and user agent disagree (Desktop Safari emulated on Linux), the platform wins.
      await spoofNavigator(
        page,
        'Linux x86_64',
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
      );
      expect(await shortcuts.modKey()).toBe('Control');
      await spoofNavigator(page, 'MacIntel', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36');
      expect(await shortcuts.modKey()).toBe('Meta');

      // On the app, whatever its platform adapter registered is authoritative.
      await scenario.goto('root');
      const registered = await page.evaluate(() => window.__app?.modKey?.() ?? null);
      if (registered !== null) expect(await shortcuts.modKey()).toBe(registered === 'meta' ? 'Meta' : 'Control');
    },
  );

  test('project options become init scripts', async ({ page, unsupportedCss, rootFontSize }) => {
    await page.goto('data:text/html,<p>x</p>');
    const state = await page.evaluate(() => ({
      fieldSizing: CSS.supports('field-sizing', 'content'),
      fieldSizingCondition: CSS.supports('(field-sizing: content)'),
      display: CSS.supports('display', 'grid'),
      rootFontSize: document.documentElement.style.getPropertyValue('font-size'),
    }));
    expect(state.display).toBe(true);
    if (unsupportedCss.includes('field-sizing')) {
      expect(state).toMatchObject({ fieldSizing: false, fieldSizingCondition: false });
    }
    expect(state.rootFontSize).toBe(rootFontSize ?? '');
  });

  test('rAF sampler runs inside the page via evaluateHandle', SKIP_VARIANTS, async ({ page }) => {
    await page.goto('data:text/html,<p>x</p>');
    // Warm-up: a fresh headless page may not tick rAF right away.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const sampler = await page.evaluateHandle(createRafSampler, {});
    await sampler.evaluate((s) => {
      s.start();
    });
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 250)));
    const stats = await sampler.evaluate((s) => s.stop());
    expect(stats.frames).toBeGreaterThan(3);
    expect(stats.deltas).toHaveLength(stats.frames - 1);
  });

  test('CDP metrics and CPU throttling (Chromium only)', SKIP_VARIANTS, async ({ page }, testInfo) => {
    // Once is enough: the Chromium-based device projects drive the same engine, and every extra run is
    // another timing-sensitive sample taken while the other workers load the CPU.
    test.skip(testInfo.project.name !== 'chromium', 'CDP is Chromium-only; checked once, in the desktop project');
    expect(isChromium(page)).toBe(true);
    await page.goto('data:text/html,<p>x</p>');
    // Iterations of a 50 ms busy loop run as a PAGE task (ScriptDuration ignores evaluate-run code).
    const spin = (): Promise<number> =>
      page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            setTimeout(() => {
              const start = performance.now();
              let iterations = 0;
              while (performance.now() - start < 50) iterations += 1;
              resolve(iterations);
            }, 0);
          }),
      );
    const cdp = await openCdp(page);
    try {
      const delta = await cdp.measure(async () => {
        await spin();
      });
      expect(delta['ScriptDuration']).toBeGreaterThan(30);
      // Medians of three 50 ms spins per condition: one sample is at the mercy of whatever else the
      // machine runs at that moment (parallel workers, another lane).
      const spins = async (): Promise<number> => median([await spin(), await spin(), await spin()]);
      await cdp.setCpuThrottling(4);
      const throttled = await spins();
      await cdp.setCpuThrottling(1);
      const normal = await spins();
      // 4× throttling leaves roughly a quarter of the iterations; the bound only has to prove it bites.
      expect(throttled).toBeLessThan(normal * 0.75);
    } finally {
      await cdp.detach();
    }
  });

  test('CSP collector sees violations on a page with a policy', async ({ page, cspViolations }) => {
    cspViolations.allowViolations('this test provokes a violation to prove the collector works');
    await page.route('**/csp-probe', (route) =>
      route.fulfill({
        contentType: 'text/html',
        headers: { 'content-security-policy': "default-src 'self'; style-src 'self'" },
        body: '<!doctype html><p style="color: red">inline style attribute</p>',
      }),
    );
    await page.goto('/csp-probe');
    await expect.poll(() => cspViolations.list().length).toBeGreaterThan(0);
    expect(cspViolations.list()[0]).toMatchObject({ disposition: 'enforce' });
    expect(cspViolations.list()[0]?.directive).toMatch(/^style-src/);
  });

  test('CSP settle waits for violations that happen shortly after load', async ({ page, cspViolations }) => {
    cspViolations.allowViolations('this test provokes a late violation to prove settle() waits for it');
    const policy = { 'content-security-policy': "default-src 'self'; style-src 'self'" };
    await page.route('**/csp-late', (route) =>
      route.fulfill({
        contentType: 'text/html',
        headers: policy,
        body: '<!doctype html><title>late</title><p id="late">late</p><script src="/csp-late.js"></script>',
      }),
    );
    // A style ATTRIBUTE (not CSSOM) set 300 ms after load: what teardown used to miss after a bare goto.
    await page.route('**/csp-late.js', (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        headers: policy,
        body: "setTimeout(() => document.getElementById('late').setAttribute('style', 'color: red'), 300);",
      }),
    );
    await page.goto('/csp-late');
    await cspViolations.settle();
    expect(cspViolations.list().map((violation) => violation.directive)).toEqual([expect.stringMatching(/^style-src/)]);
  });

  test(
    'WebKit screenshots: their CSP artifact is dropped only inside ignoringScreenshotArtifacts',
    SKIP_VARIANTS,
    async ({ page, browserName, scenario, cspViolations, consoleErrors }) => {
      test.skip(browserName !== 'webkit', "Only Playwright's WebKit build injects a stylesheet per screenshot");
      await scenario.goto('root');
      await cspViolations.settle();
      await cspViolations.ignoringScreenshotArtifacts(() => page.screenshot());
      await cspViolations.settle();
      expect(cspViolations.list()).toEqual([]);
      expect(await consoleErrors.list()).toEqual([]);

      // Outside the window the very same capture is reported: the filter is a time window, not a pattern.
      cspViolations.allowViolations('provokes the WebKit screenshot artifact on purpose');
      await page.screenshot();
      await cspViolations.settle();
      expect(cspViolations.list()).toEqual([
        expect.objectContaining({ directive: 'style-src-elem', blockedURI: 'inline' }),
      ]);
    },
  );
});
