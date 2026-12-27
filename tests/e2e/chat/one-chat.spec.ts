/**
 * The Chat tab on sessions keeps what it had (one chat, lane 15d), in a real browser over the mock backend: a new
 * chat asking for a draft gets the document's card and the canvas opens on it beside the chat (a Sheet on medium and
 * compact layouts); the reply's More menu has Copy link; a `?message=` link opens the chat at that message, marked;
 * Share is in its header; an old chat not moved yet says so (step 17). Written for the end-of-batch gate (not run per
 * step).
 */
import type { Page } from '@playwright/test';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import {
  CANVAS_REPLY,
  importedSessionId,
  messageId,
  MOCK_CONVERSATION_IDS,
  MOCK_NOT_MOVED_CONVERSATION_ID,
} from '../../../src/mocks/chat.mock.ts';
import { expect, test } from '../fixtures.ts';
import { composer, en, fill, send } from './support.ts';

test.skip(!CAPABILITIES.code.enabled, 'the Chat tab is on sessions only with the Code workspace');

const REPLY_TIMEOUT = 15_000;

const layoutOf = (page: Page): Promise<string | undefined> =>
  page.evaluate(() => document.documentElement.dataset['layout']);

/** A new chat from /chat, its first message sent: the one chat opens on it. */
async function startChat(page: Page, text: string): Promise<void> {
  if ((await layoutOf(page)) === 'compact') await page.getByRole('button', { name: en.chat.sidebar.newChat }).click();
  await expect(composer(page)).toBeVisible();
  await send(page, text);
  await expect(page.getByRole('textbox', { name: en.code.chats.composerLabel })).toBeVisible({
    timeout: REPLY_TIMEOUT,
  });
}

test('a draft asked for in a new chat opens beside it in the canvas', async ({ page, scenario }) => {
  test.skip(!CAPABILITIES.chat.canvas, 'chat.canvas is off');
  await scenario.goto('chat');
  await startChat(page, 'Please draft a launch plan');
  // On a phone the canvas opens as a modal Sheet as soon as the reply completes, which hides the feed from the
  // accessibility tree: the card's Open is looked for whether or not the Sheet is already over it.
  await expect(page.getByRole('button', { name: en.ui.documentCard.open, includeHidden: true })).toBeVisible({
    timeout: REPLY_TIMEOUT,
  });
  await expect(page).toHaveURL(/[?&]canvas=/, { timeout: REPLY_TIMEOUT });
  const canvas =
    (await layoutOf(page)) === 'expanded'
      ? page.getByRole('region', { name: fill(en.chat.canvas.region, { title: CANVAS_REPLY.title }) })
      : page.getByRole('dialog', { name: en.chat.canvas.label });
  await expect(canvas.getByRole('textbox', { name: en.chat.canvas.titleLabel })).toHaveValue(CANVAS_REPLY.title);
});

test('a reply’s More menu has Copy link, and its link opens the chat at it, marked', async ({ page, scenario }) => {
  test.skip(!CAPABILITIES.reach.deepLinks, 'reach.deepLinks is off');
  await scenario.goto('chat');
  await startChat(page, 'Hello there');
  const more = page.getByRole('button', { name: en.ui.messageActions.more });
  await expect(more.last()).toBeVisible({ timeout: REPLY_TIMEOUT });
  await more.last().click();
  await expect(page.getByRole('menuitem', { name: en.reach.link.copy })).toBeVisible();
  await page.keyboard.press('Escape');

  // A link opens a new page, whose mock backend holds the fixture chats only (the chat started above left with the
  // page that made it): the link names a reply of an imported chat by the id it had in the Chat tab, the URL from
  // before (`/chat/<conversation>?message=`), which opens its session at that reply, marked and focused.
  const welcome = MOCK_CONVERSATION_IDS.welcome;
  const marked = page.locator('[role="feed"] [aria-current="true"]');
  await scenario.gotoPath(`/chat/${welcome}?message=${encodeURIComponent(messageId(welcome, 2))}`);
  await expect(marked).toHaveCount(1, { timeout: REPLY_TIMEOUT });
  await expect(marked).toBeInViewport();
  // Focus is on its row (the feed's article holding the marked message).
  await expect(
    page.locator('[role="feed"] > article').filter({ has: page.locator('[aria-current="true"]') }),
  ).toBeFocused();
  // Shown: the param leaves the URL.
  await expect(page).toHaveURL(new RegExp(`/chat/${importedSessionId(welcome)}$`));

  // A link to a message that is not loaded opens the chat at its latest, with nothing marked.
  await scenario.gotoPath(`/chat/${importedSessionId(welcome)}?message=${encodeURIComponent('missing-id')}`);
  await expect(page.getByRole('textbox', { name: en.code.chats.composerLabel })).toBeVisible({
    timeout: REPLY_TIMEOUT,
  });
  await expect(page.locator('[role="feed"] > article').last()).toBeVisible();
  await expect(page.locator('[aria-current="true"]')).toHaveCount(0);
});

// One chat step 17: the old assistant view is retired. An old chat the import has not moved yet (the mock keeps one
// fixture so) says so under its title, with no composer, and nothing in it is lost.
test('an old chat not moved yet says so, with no composer', async ({ page, scenario }) => {
  await scenario.gotoPath(`/chat/${MOCK_NOT_MOVED_CONVERSATION_ID}`);
  await expect(page.getByText(en.chat.notMoved.title)).toBeVisible({ timeout: REPLY_TIMEOUT });
  await expect(page.getByText(en.chat.notMoved.description)).toBeVisible();
  await expect(composer(page)).toHaveCount(0);
  await expect(page.locator('[role="feed"]')).toHaveCount(0);
});

// One chat step 17: sharing.conversations is on, on sessions only (a view link).
test('a chat on sessions has Share in its header', async ({ page, scenario }) => {
  test.skip(!CAPABILITIES.sharing.conversations, 'sharing.conversations is off');
  await scenario.goto('chat');
  await startChat(page, 'Hello there');
  await expect(page.getByRole('button', { name: en.sharing.action })).toBeVisible({ timeout: REPLY_TIMEOUT });
});

// One chat step 17c: the mock's other fixture chats are what the import leaves: opening one opens its session, with
// the old chat's turns on the one chat's surface.
test('an imported chat opens as its session, with its turns and a composer', async ({ page, scenario }) => {
  await scenario.gotoPath(`/chat/${MOCK_CONVERSATION_IDS.research}`);
  await expect(page).toHaveURL(new RegExp(`/chat/${importedSessionId(MOCK_CONVERSATION_IDS.research)}`), {
    timeout: REPLY_TIMEOUT,
  });
  await expect(page.getByRole('textbox', { name: en.code.chats.composerLabel })).toBeVisible({
    timeout: REPLY_TIMEOUT,
  });
  await expect(page.getByText(en.chat.notMoved.title)).toHaveCount(0);
  await expect(page.locator('[role="feed"] > article').last()).toBeVisible();
});
