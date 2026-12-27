/**
 * Shell semantics and keyboard-only use, per project (desktop: NavRail; Pixel: BottomTabs): landmarks, the
 * skip control, Tab-reachable nav links with aria-current, RouteFocus after navigating, and the title. The pages
 * are samples derived from config/features.ts (SAMPLE_PAGES), so disabling a feature never breaks these.
 */
import type { Page } from '@playwright/test';
import { COMPACT_NAV_MAX_TABS } from '../../../config/features.ts';
import { paths } from '../../../src/app/route-paths.ts';
import { expect, test } from '../fixtures.ts';
import {
  en,
  isCompact,
  NAV_ORDER,
  NAV_TITLES,
  navTitlesOn,
  RAIL_ORDER,
  RAIL_TITLES,
  pageTitle,
  profileControl,
  RAIL_TOOLS,
  SAMPLE_HEADING,
  SAMPLE_PAGE,
  SAMPLE_PAGES,
  tokenLength,
} from './support.ts';

/** Compact with more features than tabs: some destinations sit under "More" instead of in the bar. */
const overflows = async (page: Page): Promise<boolean> =>
  (await isCompact(page)) && NAV_TITLES.length > COMPACT_NAV_MAX_TABS;

test.describe('shell landmarks', () => {
  test('one main, one primary nav listing the enabled features in order, current page marked', async ({
    page,
    scenario,
  }) => {
    await scenario.goto(SAMPLE_PAGE, 'empty');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(SAMPLE_HEADING);
    await expect(page.getByRole('main')).toHaveCount(1);
    const nav = page.getByRole('navigation', { name: en.shell.primaryNav });
    await expect(page.getByRole('navigation')).toHaveCount(1);
    if (!(await overflows(page))) {
      await expect(nav.getByRole('link')).toHaveText(await navTitlesOn(page));
      await expect(nav.locator('[aria-current="page"]')).toHaveText(en.shell.routes[SAMPLE_PAGE]);
    }
    // Navigation is links, never a tablist (the page itself may have tabs of its own).
    await expect(nav.getByRole('tablist')).toHaveCount(0);
    await expect(nav.getByRole('tab')).toHaveCount(0);
    await expect(page).toHaveTitle(pageTitle(en.shell.routes[SAMPLE_PAGE]));
  });
});

test.describe('frame geometry', () => {
  test('primary nav and main tile the viewport without overlapping', async ({ page, scenario }) => {
    // A plain page's frame. Chat (the sample of a chat-only app) adds its conversation column between the rail and
    // main; tests/e2e/chat covers that layout.
    test.skip(SAMPLE_PAGE === 'chat', 'needs a page without the sidebar column');
    await scenario.goto(SAMPLE_PAGE, 'populated');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(SAMPLE_HEADING);
    const viewport = page.viewportSize();
    const nav = await page.getByRole('navigation', { name: en.shell.primaryNav }).boundingBox();
    const main = await page.locator('main').boundingBox();
    // The decorative layer that paints main's panel (right before main, in the same grid cell).
    const ground = await page.locator('main').locator('xpath=preceding-sibling::*[1]').boundingBox();
    if (!viewport || !nav || !main || !ground) throw new Error('missing geometry');
    const close = (a: number, b: number): void => {
      expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
    };
    // Main's panel is exactly main's box (its wash and corners never scroll away with main's content).
    close(ground.x, main.x);
    close(ground.y, main.y);
    close(ground.width, main.width);
    close(ground.height, main.height);

    if (await isCompact(page)) {
      // Full-bleed: bottom tabs under main, both full width.
      close(main.y, 0);
      close(main.y + main.height, nav.y);
      close(nav.y + nav.height, viewport.height);
      close(main.width, viewport.width);
      close(nav.width, viewport.width);
    } else {
      // Floating panels: the rail sits on the sky at the inline start, edge to edge in its column; main is a
      // panel with a strip of sky (--layout-panel-gap) between it and the rail and around its other edges.
      const gap = await tokenLength(page, '--layout-panel-gap');
      expect(gap).toBeGreaterThan(0);
      close(nav.x, 0);
      close(nav.x + nav.width + gap, main.x);
      close(main.x + main.width, viewport.width - gap);
      close(main.y, gap);
      close(main.y + main.height, viewport.height - gap);
      close(nav.y, gap);
      close(nav.height, main.height);
    }
  });

  test('main is a floating panel on medium/expanded: panel corners and the md elevation', async ({
    page,
    scenario,
  }) => {
    await scenario.goto(SAMPLE_PAGE, 'populated');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(SAMPLE_HEADING);
    const ground = page.locator('main').locator('xpath=preceding-sibling::*[1]');
    const look = await ground.evaluate((element) => {
      const style = getComputedStyle(element);
      return { radius: style.borderStartStartRadius, shadow: style.boxShadow };
    });
    if (await isCompact(page)) {
      expect(look).toEqual({ radius: '0px', shadow: 'none' });
    } else {
      expect(Number.parseFloat(look.radius)).toBeCloseTo(await tokenLength(page, '--radius-panel'), 0);
      expect(look.shadow).not.toBe('none');
    }
  });

  test('rail items fill the rail and never widen it: no sideways scrolling, every link inside the column', async ({
    page,
    scenario,
  }) => {
    await scenario.goto(SAMPLE_PAGE, 'empty');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(SAMPLE_HEADING);
    test.skip((await page.locator('html').getAttribute('data-layout')) === 'compact', 'the rail is medium/expanded');
    const nav = page.getByRole('navigation', { name: en.shell.primaryNav });
    // A horizontally scrollable <nav> clips the focus rings at its edges and, in Firefox, becomes a tab stop.
    const overflow = await nav.evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const rail = await nav.boundingBox();
    if (!rail) throw new Error('missing geometry');
    // Every destination, then the profile picture at the rail's foot (below the last link).
    const items = [...(await nav.getByRole('link').all()), profileControl(page)];
    for (const item of items) {
      const box = await item.boundingBox();
      if (!box) throw new Error('missing item geometry');
      expect(box.x, await item.innerText()).toBeGreaterThanOrEqual(rail.x - 0.5);
      expect(box.x + box.width, await item.innerText()).toBeLessThanOrEqual(rail.x + rail.width + 0.5);
    }
    // The picture, plus the rail's tool (search) when its capability is on.
    await expect(nav.locator('[data-ui="nav-action"]')).toHaveCount(1 + RAIL_TOOLS);
    // The profile picture sits at the rail's foot, right under the last destination (pinned `end` ones included).
    // (At large text sizes the rail scrolls vertically: the picture is scrolled to, then it is inside the rail's box.)
    await profileControl(page).scrollIntoViewIfNeeded();
    const links = await nav.getByRole('link').all();
    const last = await links.at(-1)?.boundingBox();
    const beforeLast = await links.at(-2)?.boundingBox();
    const profile = await profileControl(page).boundingBox();
    if (!last || !profile) throw new Error('missing rail geometry');
    if (beforeLast) expect(last.y).toBeGreaterThan(beforeLast.y + beforeLast.height - 0.5);
    expect(profile.y).toBeGreaterThanOrEqual(last.y + last.height - 0.5);
    expect(profile.y + profile.height).toBeLessThanOrEqual(rail.y + rail.height + 0.5);
  });
});

test.describe('rail labels', () => {
  test('no rail label is cut: a long one wraps at its words and the rail is as wide as its longest word', async ({
    page,
    scenario,
  }) => {
    await scenario.goto(SAMPLE_PAGE, 'empty');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(SAMPLE_HEADING);
    test.skip(await isCompact(page), 'the rail is medium/expanded');
    const nav = page.getByRole('navigation', { name: en.shell.primaryNav });
    // A label part wider than its box is a cut word (the old ellipsis: "Integratio…").
    const cut = await nav.evaluate((element) =>
      Array.from(element.querySelectorAll<HTMLElement>('[data-ui="nav-item"] > span, [data-ui="nav-action"] > span'))
        .filter((part) => part.clientWidth > 0 && part.scrollWidth > part.clientWidth + 1)
        .map((part) => part.textContent),
    );
    expect(cut).toEqual([]);
    // Every link's accessible name is its whole destination name.
    await expect(nav.getByRole('link')).toHaveText(RAIL_TITLES);
    for (const id of RAIL_ORDER) {
      await expect(nav.getByRole('link', { name: en.shell.routes[id], exact: true })).toHaveCount(1);
    }
  });
});

test.describe('keyboard', () => {
  test('the skip control is the first tab stop and moves focus to the page heading', async ({ page, scenario }) => {
    await scenario.goto(SAMPLE_PAGE);
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading).toHaveText(SAMPLE_HEADING);

    const skip = page.getByRole('button', { name: en.shell.skipToContent });
    // The clipping wrapper's box is what is visible (the button keeps its own size inside it).
    const width = async (): Promise<number> => (await skip.locator('..').boundingBox())?.width ?? 0;
    // Visually hidden (clipped to a hairline) until focused…
    const hidden = await width();
    await page.keyboard.press('Tab');
    await expect(skip).toBeFocused();
    // …and fully shown while focused (WCAG 2.4.7 / 2.4.11: the focused control is visible).
    await expect.poll(width).toBeGreaterThan(hidden * 10);
    await expect(skip).toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(heading).toBeFocused();
  });

  test('every nav link is reachable with Tab and activates with Enter; focus lands on the new h1', async ({
    page,
    scenario,
  }) => {
    // Two sample pages to reach by keyboard, starting from another enabled page (chat when there is no third).
    const targets = SAMPLE_PAGES.slice(0, 2);
    const start = SAMPLE_PAGES[2] ?? NAV_ORDER.find((id) => !targets.includes(id));
    test.skip(targets.length < 2 || start === undefined, 'needs three enabled features');
    if (start === undefined) return;
    await scenario.goto(start);
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading).toHaveText(en.shell.routes[start]);
    test.skip(await overflows(page), 'a destination may sit under "More" (covered by the nav-overflow unit test)');
    const nav = page.getByRole('navigation', { name: en.shell.primaryNav });

    for (const id of targets) {
      const link = nav.getByRole('link', { name: en.shell.routes[id] });
      // Keyboard only: Tab toward the link until it has focus (bounded so a trap fails instead of hanging): forward
      // from the page's start, backward (Shift+Tab) from a focus after it, such as the new page's h1. Forward from
      // the h1 would have to wrap past the page's last stop, and Playwright's Firefox never wraps: with no browser
      // toolbar to pass through, focus stays on the last stop.
      const behind = await link.evaluate((element) => {
        const active = document.activeElement;
        if (active === null || active === document.body) return false;
        return (element.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
      });
      for (let presses = 0; presses < 60; presses++) {
        if (await link.evaluate((element) => element === document.activeElement)) break;
        await page.keyboard.press(behind ? 'Shift+Tab' : 'Tab');
      }
      await expect(link).toBeFocused();
      await page.keyboard.press('Enter');

      await expect(page).toHaveURL(paths.route(id));
      await expect(heading).toHaveText(en.shell.routes[id]);
      await expect(heading).toBeFocused();
      await expect(link).toHaveAttribute('aria-current', 'page');
      await expect(page).toHaveTitle(pageTitle(en.shell.routes[id]));
    }
  });

  test('Shift+Tab walks back from the content into the primary navigation (no focus trap)', async ({
    page,
    scenario,
  }) => {
    await scenario.goto(SAMPLE_PAGE, 'empty');
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading).toHaveText(SAMPLE_HEADING);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(heading).toBeFocused();

    const nav = page.getByRole('navigation', { name: en.shell.primaryNav });
    let reached = false;
    // Rail layouts reach the nav directly; on compact the tabs follow main in DOM order, so backwards
    // navigation wraps past the skip control to reach them.
    for (let presses = 0; presses < 60 && !reached; presses++) {
      await page.keyboard.press('Shift+Tab');
      reached = await nav.evaluate((element) => element.contains(document.activeElement));
    }
    expect(reached).toBe(true);
  });
});
