/**
 * The Code tab's chat strip (2026-11-29; src/features/code/views/chat-strip): one thin row above the header of
 * every Code page (the projects page, a projectless chat, a project), on wide screens and phones. A chat left while
 * its reply was still coming wears the blue dot once the reply ends, a session waiting on the person leads the row,
 * and pressing the dotted chat opens it and clears the dot.
 */
import type { Locator, Page } from '@playwright/test';
import { paths } from '../../../src/app/route-paths.ts';
import { SAMPLE_SESSION } from '../../../src/mocks/code.mock.ts';
import { MOCK_TIMING } from '../../../src/mocks/timing.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, isCompact } from './support.ts';

const copy = en.code;
const strip = (page: Page) => page.getByRole('navigation', { name: copy.chatStrip.label });
const items = (page: Page) => strip(page).locator('[data-ui="chat-strip-item"]');
const item = (page: Page, title: string) => strip(page).getByRole('link', { name: title, exact: true });

/** The strip sits above the page's heading: its bottom edge is at or above the h1's top. */
async function expectAboveHeading(page: Page): Promise<void> {
  const row = await strip(page).boundingBox();
  const heading = await page.locator('h1').first().boundingBox();
  expect(row).not.toBeNull();
  expect(heading).not.toBeNull();
  expect((row?.y ?? 0) + (row?.height ?? 0)).toBeLessThanOrEqual((heading?.y ?? 0) + 1);
  // Thin, like a tab bar: one line.
  expect(row?.height ?? 999).toBeLessThan(64);
}

/** Sends `text` from a composer once the page has taken it in (its Send enables then: ./code.spec.ts). */
async function send(page: Page, field: Locator, text: string): Promise<void> {
  await expect(field).toBeEnabled({ timeout: 15_000 });
  await field.fill(text);
  await expect(
    page.locator('[data-ui="agent-composer"]').getByRole('button', { name: en.ui.chat.sendSlot.send }).first(),
  ).toBeEnabled();
  await field.press('Enter');
  await expect(field).toHaveValue('');
}

test.describe('code · chat strip', () => {
  test.skip(!featureEnabled('code'), 'the code feature is disabled in config/features.ts');

  test('above every Code page; waiting first; a dot that clears on click', async ({ page, scenario }, info) => {
    test.setTimeout(120_000);
    const shot = async (name: string): Promise<void> => {
      const dir = process.env['CHAT_STRIP_SHOTS'];
      if (dir !== undefined) await page.screenshot({ path: `${dir}/${info.project.name}-${name}.png` });
    };

    // The projects page: the sample session is in the row, above the "Code" heading.
    await scenario.gotoPath(paths.route('code'));
    await expect(item(page, SAMPLE_SESSION.title)).toBeVisible({ timeout: 15_000 });
    await expectAboveHeading(page);
    await shot('1-projects');

    // A projectless chat: it opens as the current chat of the row.
    await page.getByRole('button', { name: copy.chats.new }).first().click();
    await expect(page).toHaveURL(/[?&]chat=/u);
    const chatTitle = 'New session';
    await expect(item(page, chatTitle)).toHaveAttribute('aria-current', 'page', { timeout: 15_000 });
    await expectAboveHeading(page);
    // Ask, then leave while the reply is under way: it ends while the person is in the project (the mock ends a reply
    // its page left; the server's runs on: either way a reply ended unseen). Past the stream's accept, before its words.
    await send(page, page.getByRole('textbox', { name: copy.chats.composerLabel }), 'hello there');
    await page.waitForTimeout(MOCK_TIMING.streamAcceptMs + MOCK_TIMING.firstTokenMs / 2);
    await item(page, SAMPLE_SESSION.title).click();

    // The project: the row is still on top, the project's session is the current one.
    await expect(page).toHaveURL(/[?&]project=/u);
    await expect(item(page, SAMPLE_SESSION.title)).toHaveAttribute('aria-current', 'page', { timeout: 15_000 });
    await expectAboveHeading(page);
    // The chat's reply ended away from it: the blue dot.
    await expect(item(page, chatTitle)).toHaveAttribute('data-unseen', '', { timeout: 20_000 });
    await expect(item(page, chatTitle)).toHaveAccessibleDescription(
      new RegExp(`${copy.chatStrip.withNews.replace('{text}', '.*')}$`, 'u'),
    );
    await shot('2-project-dot');

    // The project's session waits on the person (the agent's edit to review): it leads the row.
    const composer = page.getByRole('textbox', { name: copy.agent.composer.cuck });
    if (!(await isCompact(page))) {
      const show = page.getByRole('button', { name: copy.workspace.showAgent });
      if ((await show.count()) > 0) await show.click();
    }
    await send(page, composer, 'fix the failing test');
    await expect(items(page).first()).toHaveAttribute('data-state', /^(running|waiting)$/u, { timeout: 20_000 });
    await expect(items(page).first()).toHaveAccessibleName(SAMPLE_SESSION.title);
    await expect(items(page).first()).toHaveAttribute('data-state', 'waiting', { timeout: 20_000 });
    await shot('3-project-waiting');

    // Pressing the dotted chat opens it and clears the dot; the session still waiting leads the row.
    await item(page, chatTitle).click();
    await expect(page).toHaveURL(/[?&]chat=/u);
    await expect(item(page, chatTitle)).toHaveAttribute('aria-current', 'page');
    await expect(item(page, chatTitle)).not.toHaveAttribute('data-unseen');
    await expect(items(page).first()).toHaveAccessibleName(SAMPLE_SESSION.title);
    await expectAboveHeading(page);
    await shot('4-chat-seen');
  });
});
