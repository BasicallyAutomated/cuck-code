/**
 * Routes: every route the app puts in its navigation renders its page on this OS's webview — reached by
 * clicking the nav (client-side routing) and by a full load of its URL (deep link / reload: Tauri's asset
 * handler falls back to index.html and the router takes over). The nav is the source of the route list,
 * so this follows the registry (src/app/routes.ts) without restating which routes are dev-only. Every
 * route, chat included, must render its heading: a missing one fails the run.
 *
 * "The nav" is the shell's primary navigation (PrimaryNav: the NavRail or the BottomTabs), found by its
 * `data-primary-nav` hook — never any <nav>: pages hold others (the privacy footer's legal links), and its
 * accessible name follows the webview's language.
 */
import { $, $$, browser, expect } from '@wdio/globals';
import { paths, ROUTE_SEGMENTS, type RouteId } from '../../../src/app/route-paths.ts';
import { cspViolationCount, currentPath, openRoute, waitForBoot } from '../app.ts';

const REGISTERED = new Map((Object.keys(ROUTE_SEGMENTS) as RouteId[]).map((id) => [paths.route(id), id]));

/** The primary navigation's links (src/app/shell/PrimaryNav.tsx). */
const NAV_LINKS = 'nav[data-primary-nav] a[href]';

/** Nav links currently on screen (NavRail or BottomTabs, whichever the layout shows), by path. */
async function visibleNavLinks(): Promise<Map<string, WebdriverIO.Element>> {
  const found = new Map<string, WebdriverIO.Element>();
  for (const link of await $$(NAV_LINKS).getElements()) {
    if (!(await link.isDisplayed())) continue;
    const href = await link.getAttribute('href');
    if (href !== null) found.set(new URL(href, 'tauri://localhost').pathname, link);
  }
  return found;
}

async function reached(path: string): Promise<boolean> {
  try {
    await browser.waitUntil(async () => (await currentPath()) === path, { timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

/** Every page renders its <h1> in all four states (loading, empty, error, populated). */
async function hasHeading(): Promise<boolean> {
  try {
    await $('h1').waitForDisplayed({ timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

describe('native routes', () => {
  let navPaths: string[] = [];

  before(async () => {
    await waitForBoot();
    await $(NAV_LINKS).waitForDisplayed({ timeoutMsg: 'no navigation links rendered' });
    navPaths = [...(await visibleNavLinks()).keys()];
  });

  it('opens on the default route', async () => {
    await openRoute('root');
    // `/` redirects in the router's loader, which may settle after the first commit that waitForBoot sees.
    await browser
      .waitUntil(async () => (await currentPath()) === paths.home(), { timeout: 10_000 })
      .catch(() => undefined);
    expect(await currentPath()).toBe(paths.home());
  });

  it('navigates only to registered routes', () => {
    expect(navPaths.length).toBeGreaterThan(0);
    for (const path of navPaths) expect(REGISTERED.has(path)).toBe(true);
  });

  // Every route is visited even when one fails, so a run reports all broken routes at once.
  it('renders every nav route by clicking through the navigation', async () => {
    const problems: string[] = [];
    for (const path of navPaths) {
      // Re-query each time: a route change may re-render the nav.
      const link = (await visibleNavLinks()).get(path);
      if (link === undefined) {
        problems.push(`${path}: nav link disappeared`);
        continue;
      }
      await link.click();
      if (!(await reached(path))) {
        problems.push(`${path}: never reached`);
        continue;
      }
      if (!(await hasHeading())) problems.push(`${path}: no page heading`);
      if ((await link.getAttribute('aria-current')) !== 'page') problems.push(`${path}: link not aria-current`);
    }
    expect(problems).toEqual([]);
  });

  it('renders every nav route from a full load of its URL (deep link / reload)', async () => {
    const problems: string[] = [];
    for (const path of navPaths) {
      const id = REGISTERED.get(path);
      if (id === undefined) {
        problems.push(`${path}: not a registered route`);
        continue;
      }
      await openRoute(id);
      if ((await currentPath()) !== path) problems.push(`${path}: redirected to ${await currentPath()}`);
      else if (!(await hasHeading())) problems.push(`${path}: no page heading after a reload`);
    }
    expect(problems).toEqual([]);
  });

  it('walked every route without a CSP violation', async () => {
    expect(await cspViolationCount()).toBe(0);
  });
});
