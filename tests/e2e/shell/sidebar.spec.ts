/**
 * The ShellSidebar slot in a real browser: on medium/compact a modal drawer that overlays main (main's width
 * never changes), takes focus, and returns it to its trigger on Escape — also when what the user chose in it
 * remounted the page header, trigger included; on expanded a column that toggles in one step. Only pages that
 * register a ShellSidebar get either — today the chat page (its own slice), so the specs skip with a reason
 * until a page in this build registers one.
 */
import type { Locator, Page } from '@playwright/test';
import { importedSessionId, MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { brand } from '../brand.ts';
import { expect, test } from '../fixtures.ts';
import { en, tokenLength } from './support.ts';

/** Waits for the page to settle, then reports whether `control` exists (it only does with a sidebar). */
async function present(page: Page, control: Locator): Promise<boolean> {
  await expect(page.getByRole('main')).toBeVisible();
  return control.waitFor({ timeout: 5_000 }).then(
    () => true,
    () => false,
  );
}

const NO_SIDEBAR = 'no page in this build registers a ShellSidebar yet (the chat page, owned by its slice)';

/** On the desktop project, narrows the window to the medium layout so the sidebar is a drawer. */
async function useDrawerLayout(page: Page): Promise<void> {
  const viewport = page.viewportSize();
  if (viewport && viewport.width >= brand.breakpoints.expanded) {
    await page.setViewportSize({
      width: Math.floor((brand.breakpoints.medium + brand.breakpoints.expanded) / 2),
      height: viewport.height,
    });
  }
}

test.describe('sidebar drawer (medium / compact)', () => {
  test('opens over main, takes focus, and Escape returns focus to the trigger', async ({
    page,
    scenario,
    a11y,
    dataUi,
  }) => {
    await useDrawerLayout(page);
    await scenario.goto('chat');
    const trigger = page.getByRole('button', { name: en.shell.sidebar.open });
    test.skip(!(await present(page, trigger)), NO_SIDEBAR);

    // Not by role: while the modal drawer is open the rest of the page is hidden from the accessibility tree.
    const main = page.locator('main');
    const before = await main.boundingBox();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await trigger.focus();
    await page.keyboard.press('Enter');

    const drawer = page.getByRole('dialog');
    await expect(drawer).toBeVisible();
    await expect.poll(() => drawer.evaluate((element) => element.contains(document.activeElement))).toBe(true);
    // An overlay: the content underneath keeps its geometry.
    expect((await main.boundingBox())?.width).toBe(before?.width);
    await a11y.expectNoViolations();
    await dataUi.expectAllStamped();

    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  for (const close of ['Escape', 'the close button'] as const) {
    test(`${close} returns focus to the trigger after choosing in the drawer remounted the page header`, async ({
      page,
      scenario,
    }) => {
      await useDrawerLayout(page);
      await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.formatting });
      const trigger = page.getByRole('button', { name: en.shell.sidebar.open });
      test.skip(!(await present(page, trigger)), NO_SIDEBAR);
      await trigger.focus();
      await page.keyboard.press('Enter');
      const drawer = page.getByRole('dialog');
      await expect(drawer).toBeVisible();

      // Choose another conversation (one near the top: rendered without scrolling the virtualized list,
      // even at 200% text). The drawer stays open with focus in its list (the chat focus table), while the page
      // behind it renders that conversation — today a new view, header and drawer trigger included, so the
      // trigger the drawer was opened from is gone and the dialog's own focus return has nowhere to go.
      // The pinned conversation is the list's first row (messenger mode opens on the assistant chats, A2.40).
      // The fixture chats are sessions (imported): the list's row opens the session.
      const [name, id] = [/^How far do swallows/, importedSessionId(MOCK_CONVERSATION_IDS.research)];
      await drawer.getByRole('option', { name }).click();
      await expect(page).toHaveURL(new RegExp(`/${id}(\\?|$)`));
      await expect(drawer).toBeVisible();
      await expect.poll(() => drawer.evaluate((element) => element.contains(document.activeElement))).toBe(true);

      if (close === 'Escape') await page.keyboard.press('Escape');
      else await drawer.getByRole('button', { name: en.ui.dialog.close }).click();
      await expect(drawer).toBeHidden();
      await expect(trigger).toBeFocused();
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    });
  }
});

test.describe('sidebar column (expanded)', () => {
  test('toggles in one step and remembers the choice', async ({ page, scenario }) => {
    const viewport = page.viewportSize();
    test.skip(viewport === null || viewport.width < brand.breakpoints.expanded, 'expanded layout only');
    await scenario.goto('chat');
    const toggle = page.getByRole('button', { name: en.shell.sidebar.toggle });
    test.skip(!(await present(page, toggle)), NO_SIDEBAR);

    const column = page.getByRole('complementary');
    await expect(column).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    // rail | sidebar | main: the sidebar and main are floating panels, a strip of sky (--layout-panel-gap)
    // between each column and around the panels, and the two panels share their top and bottom edges.
    const gap = await tokenLength(page, '--layout-panel-gap');
    expect(gap).toBeGreaterThan(0);
    const close = (a: number, b: number): void => {
      expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
    };
    const navigation = page.getByRole('navigation', { name: en.shell.primaryNav });
    const nav = await navigation.boundingBox();
    const aside = await column.boundingBox();
    const main = await page.locator('main').boundingBox();
    if (!viewport || !nav || !aside || !main) throw new Error('missing geometry');
    close(nav.x + nav.width + gap, aside.x);
    close(aside.x + aside.width + gap, main.x);
    close(main.x + main.width, viewport.width - gap);
    for (const panel of [aside, main]) {
      close(panel.y, gap);
      close(panel.y + panel.height, viewport.height - gap);
    }
    await toggle.click();
    await expect(column).toHaveCount(0);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    // Without the column, main takes its place: one strip of sky after the rail.
    const rail = await navigation.boundingBox();
    const wide = await page.locator('main').boundingBox();
    if (!rail || !wide) throw new Error('missing geometry');
    close(rail.x + rail.width + gap, wide.x);
    close(wide.x + wide.width, viewport.width - gap);

    await scenario.reload();
    await expect(page.getByRole('button', { name: en.shell.sidebar.toggle })).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('complementary')).toHaveCount(0);
  });
});
