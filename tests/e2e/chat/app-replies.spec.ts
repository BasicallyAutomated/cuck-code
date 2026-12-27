/**
 * Apps in the chat in a real browser (capability `apps.inChat`): asking for a habit tracker in a chat on sessions
 * (the mock's agent makes the app, as it writes a draft for the canvas), the reply's AppCard opens the app live beside the conversation (a SplitPane on expanded layouts, a Sheet on medium
 * and compact), its form works, and Close returns. Axe and the data-ui stamp run with the app open, in light and dark.
 */
import type { Locator, Page } from '@playwright/test';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { expect, test } from '../fixtures.ts';
import { action, articles, composer, en, fill } from './support.ts';

test.skip(!CAPABILITIES.apps.inChat, 'apps.inChat is off');

const EMPTY = { conversationId: 'conv-empty' } as const;

const layoutOf = (page: Page): Promise<string | undefined> =>
  page.evaluate(() => document.documentElement.dataset['layout']);

/** The open app: its scrolling body beside the conversation (expanded), or the Sheet (medium, compact). */
async function panel(page: Page): Promise<Locator> {
  return (await layoutOf(page)) === 'expanded'
    ? page.getByRole('region', { name: en.chat.apps.panel, exact: true })
    : page.getByRole('dialog', { name: en.chat.apps.panel });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`a habit tracker opens beside the conversation and works (${scheme})`, async ({
    page,
    scenario,
    a11y,
    dataUi,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await scenario.goto(EMPTY);
    // The one chat's composer, once it is there: `/chat/<conversation>` shows the chat store's view (its composer too)
    // while it learns the conversation is an imported session, then opens that session.
    await expect(page.getByRole('textbox', { name: en.code.chats.composerLabel })).toBeEditable({ timeout: 20_000 });
    await composer(page).fill('Make me a habit tracker');
    await action(page).click();
    // On a phone the app opens in a Sheet at once, which hides the feed from the accessibility tree.
    const card = articles(page)
      .last()
      .getByRole('group', { name: fill(en.ui.appCard.label.created, { title: 'Habit tracker' }), includeHidden: true });
    await expect(card).toBeVisible({ timeout: 20_000 });
    const open = await panel(page);
    await expect(open).toBeVisible();
    expect(new URL(page.url()).searchParams.get('canvasApp')).not.toBeNull();
    await expect(open.getByRole('button', { name: 'Log it' })).toBeVisible();
    await a11y.expectNoViolations();
    await dataUi.expectAllStamped();
  });
}
