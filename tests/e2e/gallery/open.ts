/**
 * Opening /__gallery (the UI library's e2e target) for a test, and waiting for the page it means: the route arrived
 * and rendered, then every lazily loaded part on it (code and terminal engines, rich-text editors, mascot scenes,
 * number-range filters: `[data-lazy-pending]`, packages/ui/src/lib/lazy-pending.ts) is there, its fonts are in and its
 * pictures decoded. Until then the page's layout still moves — a section scrolled to drifts away ("waiting for
 * element to be stable"), a screenshot catches a stand-in, a count of buttons misses an editor's toolbar.
 */
import type { Locator, Page, Request } from '@playwright/test';
import { GALLERY_SECTION_PARAM } from '../../../src/app/route-paths.ts';
import { expect, test, type ScenarioFixture } from '../fixtures.ts';

/**
 * For the waits that may take what the test has left. The gallery is a lazy route rendering the whole library
 * (thousands of elements) after the app is ready, and its lazy parts load after that: on a loaded machine (many
 * workers, cold caches) that is tens of seconds, which is slow, not wrong. Something that never arrives still fails,
 * at the test's own timeout, with the wait it was on named in the report.
 */
const UNTIL_TEST_TIMEOUT = { timeout: 0 } as const;

/**
 * Opens the gallery and waits until it is settled (see the header). With `section`, only that section renders
 * (`?section=`; a list renders those few): a test that drives one section passes it, as the whole library is slow
 * to render and to scan (tens of seconds on a loaded machine). `params` adds other query parameters (`?tune`).
 */
/** Requests of a page that have started and not yet finished or failed, by page (for what a stuck gallery reports). */
const inFlight = new WeakMap<Page, Map<Request, number>>();

function trackRequests(page: Page): void {
  if (inFlight.has(page)) return;
  const open = new Map<Request, number>();
  inFlight.set(page, open);
  page.on('request', (request) => open.set(request, Date.now()));
  page.on('requestfinished', (request) => open.delete(request));
  page.on('requestfailed', (request) => open.delete(request));
}

export async function openGallery(
  page: Page,
  scenario: ScenarioFixture,
  section?: string | readonly string[],
  params: Readonly<Record<string, string>> = {},
): Promise<Locator> {
  const sections = section === undefined ? [] : [section].flat();
  // The whole library is a test's work of its own: rendering and settling it takes 15-30 s of a test on a loaded run
  // (measured on an 8-worker CI runner), so such a test gets the slow budget (three times the timeout). A test that drives
  // a few sections names them instead and keeps the normal one.
  if (sections.length === 0) test.slow();
  const query = { ...params, ...(sections.length === 0 ? {} : { [GALLERY_SECTION_PARAM]: sections.join(',') }) };
  trackRequests(page);
  await scenario.goto('gallery', undefined, Object.keys(query).length === 0 ? undefined : query);
  const gallery = page.locator('[data-gallery]');
  // The page's own heading: the route's chunk has loaded and the page rendered (its sections render with it).
  await expect(gallery.getByRole('heading', { level: 1 })).toBeVisible(UNTIL_TEST_TIMEOUT);
  for (const name of sections) await expect(gallery.locator(`[data-gallery-section="${name}"]`)).toBeVisible();
  await settleGallery(page, gallery);
  return gallery;
}

/** Waits until every lazy part in `gallery` has loaded, then for fonts (the parts bring their own) and pictures. */
export async function settleGallery(page: Page, gallery: Locator): Promise<void> {
  // Most of the test's own budget, not all of it: when the wait runs out the page must still be there to be asked what
  // never arrived (the test's timeout closes it).
  const budget = Math.max(10_000, Math.floor(test.info().timeout * 0.7));
  try {
    await expect(gallery.locator('[data-lazy-pending]')).toHaveCount(0, { timeout: budget });
  } catch (error) {
    // Name what never arrived (its component and section), so a stuck page reports its cause, not only a count.
    const stuck = await gallery
      .evaluate((root) =>
        [...root.querySelectorAll('[data-lazy-pending]')].map((element) => {
          const ui = element.closest('[data-ui]')?.getAttribute('data-ui') ?? element.tagName.toLowerCase();
          const section = element.closest('[data-gallery-section]')?.getAttribute('data-gallery-section') ?? 'none';
          return `${section}/${ui}`;
        }),
      )
      .catch(() => ['(the page could not be read)']);
    const counts = new Map<string, number>();
    for (const name of stuck) counts.set(name, (counts.get(name) ?? 0) + 1);
    const summary = [...counts].map(([name, count]) => `${name} ×${String(count)}`).join(', ');
    const probe = await page
      .evaluate(async () => {
        // Is the page alive and visible, and does it draw? Frames in one second, and how many scripts have loaded.
        const frames = await new Promise<number>((resolve) => {
          let count = 0;
          const start = performance.now();
          const tick = (): void => {
            count += 1;
            if (performance.now() - start < 1000) requestAnimationFrame(tick);
            else resolve(count);
          };
          requestAnimationFrame(tick);
          setTimeout(() => {
            resolve(count);
          }, 3000);
        });
        const scripts = performance.getEntriesByType('resource').filter((entry) => entry.name.endsWith('.js')).length;
        return `visibility=${document.visibilityState} focus=${String(document.hasFocus())} frames/s=${String(frames)} scriptsLoaded=${String(scripts)}`;
      })
      .catch(() => 'probe failed');
    const now = Date.now();
    const waiting = [...(inFlight.get(page) ?? [])]
      .slice(0, 8)
      .map(([request, since]) => `${request.url().replace(/^https?:\/\/[^/]+/, '')} (${String(now - since)} ms)`);
    throw new Error(
      `lazy parts still pending: ${summary}; requests still open: ${waiting.join(', ') || 'none'}; ${probe}`,
      {
        cause: error,
      },
    );
  }
  // Fonts change metrics: screenshots and contrast checks wait for them.
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  // Sample pictures are data: URLs, decoded off the main thread: an editor that sizes itself to its picture (the
  // mask editor) changes its height when that is done.
  await gallery.evaluate((root) =>
    Promise.all([...root.querySelectorAll('img')].map((image) => image.decode().catch(() => undefined))),
  );
}
