/**
 * Replies end to end on the one chat (real workers, mock backend; an imported chat is a session and the mock's agent
 * answers it): a normal reply, every failure variant (refused before starting, interrupted midway with its partial
 * text kept and a Retry, empty, slow first token + Stop), a refused regenerate, and focus that never falls to <body>
 * on send, stop or regenerate. Also what surrounds a reply: a failed refresh of the chats list never blanks the
 * thread, drafts are never overwritten, and a new chat never pulls the user back from where they went while it was
 * being created. Each reply end is announced once
 * (complete, stopped, or assertively failed with its reason). (Gone with the old view: the client queue's unsent
 * rows: messages sent while a reply runs are steers.)
 */
import type { Page } from '@playwright/test';
import { MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { AGENT_SCRIPT } from '../../../src/mocks/code/script.ts';
import { paths } from '../../../src/app/route-paths.ts';
import { endpoint } from '../../harness/scenario.ts';
import { expect, test } from '../fixtures.ts';
import {
  action,
  activeElement,
  announcements,
  articles,
  composer,
  en,
  feed,
  importedSessionId,
  recordAnnouncements,
  requestLog,
  send,
  switchConversation,
  waitForTimeline,
} from './support.ts';

/** /chat with the new-chat composer (the compact layout shows the list there: New chat opens it). */
async function openNewChat(page: Page): Promise<void> {
  if ((await page.evaluate(() => document.documentElement.dataset['layout'])) === 'compact') {
    await page.getByRole('button', { name: en.chat.sidebar.newChat }).click();
  }
  await expect(composer(page)).toBeVisible();
}

const CONVERSATION = { conversationId: MOCK_CONVERSATION_IDS.welcome } as const;
const REPLY_TIMEOUT = 30_000;
/** What the mock agent says to a message that names none of its scenarios. */
const REPLY = AGENT_SCRIPT.fallback.slice(0, 30);
const chatReply = (page: Page) => page.locator('[role="feed"] > article').last();
/** What was spoken about a reply: the composer action's own Stop/Send swap is not a reply announcement. */
const replySpoken = async (page: Page) =>
  (await announcements(page)).filter(
    (entry) => entry.text !== en.ui.chat.sendSlot.stop && entry.text !== en.ui.chat.sendSlot.send,
  );

test.describe('replies', () => {
  test('a reply streams in, completes at the end of the chat, and is announced exactly once', async ({
    page,
    scenario,
  }) => {
    await scenario.goto(CONVERSATION);
    await waitForTimeline(page);
    await recordAnnouncements(page);
    // Positions, not rendered rows: how many articles are mounted depends on the viewport (virtualization;
    // at 320×256 or 200% text the reply alone can fill the overscan).
    const lastPosition = async (): Promise<readonly [number, number]> => {
      const last = articles(page).last();
      return [Number(await last.getAttribute('aria-posinset')), Number(await last.getAttribute('aria-setsize'))];
    };
    const [before] = await lastPosition();
    // Words that name none of the mock agent's scenarios (src/mocks/code/script.ts: "explain" reads a file), so the
    // reply is its plain answer.
    await send(page, 'Stream a reply please');
    await expect(action(page)).toHaveAttribute('data-mode', 'stop');
    await expect(page.locator('[role="feed"]')).toHaveAttribute('aria-busy', 'true');
    await expect(action(page)).toHaveAttribute('data-mode', 'send', { timeout: REPLY_TIMEOUT });
    await expect(page.locator('[role="feed"]')).toHaveAttribute('aria-busy', 'false');
    // The user's message and the reply follow every earlier message, and the thread counts both.
    await expect.poll(lastPosition).toEqual([before + 2, before + 2]);
    await expect(chatReply(page)).toContainText(REPLY);
    await expect.poll(() => replySpoken(page)).toEqual([{ politeness: 'polite', text: en.chat.announce.complete }]);
    expect(await activeElement(page)).not.toBe('body');
  });

  test('a send refused before the reply starts shows the error with Retry', async ({ page, scenario }) => {
    await scenario.goto(CONVERSATION, endpoint('sendCodeMessage', 'errorBeforeStart'));
    await waitForTimeline(page);
    await recordAnnouncements(page);
    await send(page, 'This will fail');
    const note = page.getByText(en.chatSurface.message.turnFailed.replace('{reason}', en.errors.code.unavailable));
    await expect(note).toBeVisible({ timeout: REPLY_TIMEOUT });
    await expect(page.getByRole('button', { name: en.chatSurface.message.retry })).toBeVisible();
    // One assertive announcement, with the reason.
    await expect.poll(async () => (await replySpoken(page)).length).toBe(1);
    const spoken = await replySpoken(page);
    expect(spoken[0]).toMatchObject({ politeness: 'assertive' });
    expect(spoken[0]?.text).toContain(en.errors.code.unavailable);
    // The user's message stays (the failed turn's note under it is a row of its own); nothing went to <body>.
    await expect(articles(page).filter({ hasText: 'This will fail' })).toHaveCount(1);
    await expect(articles(page).last()).toContainText(en.chatSurface.message.retry);
    expect(await activeElement(page)).not.toBe('body');
  });

  test('an interrupted reply keeps its partial text; Retry answers it again', async ({ page, scenario }) => {
    // Only the first send breaks: its Retry (the same words, sent again) is answered.
    await scenario.goto(CONVERSATION, endpoint('sendCodeMessage', 'errorMidStream', 1));
    await waitForTimeline(page);
    await recordAnnouncements(page);
    await send(page, 'Start and break');
    const reply = chatReply(page);
    await expect(reply).toContainText(en.chat.message.failed, { timeout: REPLY_TIMEOUT });
    await expect(reply).toContainText(en.errors.code.server);
    await expect(reply).toContainText(REPLY);
    await expect.poll(async () => (await replySpoken(page)).map((entry) => entry.politeness)).toEqual(['assertive']);
    await reply.getByRole('button', { name: en.chat.message.retry }).click();
    await expect(action(page)).toHaveAttribute('data-mode', 'send', { timeout: REPLY_TIMEOUT });
    await expect(chatReply(page)).not.toContainText(en.chat.message.failed);
    await expect(chatReply(page)).toContainText(REPLY);
    expect(await activeElement(page)).not.toBe('body');
  });

  test('an empty reply completes and is announced once', async ({ page, scenario }) => {
    await scenario.goto(CONVERSATION, endpoint('sendCodeMessage', 'empty'));
    await waitForTimeline(page);
    await recordAnnouncements(page);
    await send(page, 'Say nothing');
    await expect(action(page)).toHaveAttribute('data-mode', 'stop');
    await expect(action(page)).toHaveAttribute('data-mode', 'send', { timeout: REPLY_TIMEOUT });
    await expect.poll(async () => (await replySpoken(page)).length, { timeout: REPLY_TIMEOUT }).toBe(1);
    expect((await replySpoken(page))[0]).toEqual({ politeness: 'polite', text: en.chat.announce.complete });
    await expect(chatReply(page)).not.toContainText(en.chat.message.failed);
  });

  test('slow first token: Escape in the composer stops it; focus stays; the reply says it was stopped and is announced once', async ({
    page,
    scenario,
  }) => {
    await scenario.goto(CONVERSATION, endpoint('sendCodeMessage', 'loading'));
    await waitForTimeline(page);
    await recordAnnouncements(page);
    await send(page, 'Take your time');
    await expect(action(page)).toHaveAttribute('data-mode', 'stop');
    // The reply has begun (its row, waiting for its first token): a stop before the server took the send leaves no
    // reply to mark ('stopping a send before the server took it…' below).
    await expect(articles(page).filter({ hasText: 'Take your time' })).toHaveCount(1, { timeout: REPLY_TIMEOUT });
    await expect(chatReply(page)).not.toContainText('Take your time');
    await expect(chatReply(page).getByRole('heading', { level: 2, name: en.chatSurface.message.agent })).toBeAttached();
    await composer(page).focus();
    await composer(page).press('Escape');
    await expect(action(page)).toHaveAttribute('data-mode', 'send', { timeout: REPLY_TIMEOUT });
    expect(await activeElement(page)).toBe('textarea');
    await expect(chatReply(page)).toContainText(en.chat.message.stopped);
    await expect.poll(() => replySpoken(page)).toEqual([{ politeness: 'polite', text: en.chat.announce.stopped }]);
  });

  test('Stop from the action keeps focus on it (send ↔ stop is one element)', async ({ page, scenario }) => {
    await scenario.goto(CONVERSATION, endpoint('sendCodeMessage', 'slow'));
    await waitForTimeline(page);
    await composer(page).fill('Slow reply');
    await action(page).focus();
    await page.keyboard.press('Enter');
    await expect(action(page)).toHaveAttribute('data-mode', 'stop');
    await expect(action(page)).toBeFocused();
    // Stop once the reply exists and has begun (a stop before that leaves nothing to mark as stopped).
    await expect(chatReply(page)).toContainText('This is the', { timeout: REPLY_TIMEOUT });
    await page.keyboard.press('Enter');
    await expect(action(page)).toHaveAttribute('data-mode', 'send', { timeout: REPLY_TIMEOUT });
    await expect(action(page)).toBeFocused();
    await expect(chatReply(page)).toContainText(en.chat.message.stopped);
  });

  test('a regenerate the server refuses says why and leaves focus in the chat', async ({ page, scenario }) => {
    await scenario.goto(CONVERSATION, endpoint('sendCodeMessage', 'errorBeforeStart'));
    await waitForTimeline(page);
    const last = chatReply(page);
    // Regenerate is on the last reply's actions; on phones in its More menu.
    const regenerate = last.getByRole('button', { name: en.ui.messageActions.regenerate });
    if (await regenerate.isVisible()) await regenerate.click();
    else {
      await last.getByRole('button', { name: en.ui.messageActions.more }).click();
      await page.getByRole('menuitem', { name: en.ui.messageActions.regenerate }).click();
    }
    expect(await activeElement(page)).not.toBe('body');
    await expect(page.getByText(en.errors.code.unavailable).first()).toBeVisible({ timeout: REPLY_TIMEOUT });
    expect(await activeElement(page)).not.toBe('body');
  });
});

test.describe('around a reply', () => {
  test('a failed refresh of the chats list keeps the thread on screen', async ({ page, scenario }) => {
    // A reply that ends refreshes the chats list (its title, its count); the second read of it fails here.
    await scenario.goto(CONVERSATION, endpoint('listProjectlessChats', 'error', 2));
    await waitForTimeline(page);
    await send(page, 'hello there');
    await expect(action(page)).toHaveAttribute('data-mode', 'stop');
    await expect(action(page)).toHaveAttribute('data-mode', 'send', { timeout: REPLY_TIMEOUT });
    // Where the list is beside the thread it is read again, and that read fails. A phone shows the thread alone (the
    // list is behind its back button), so nothing reads the list while the thread is open: there is no refresh to fail.
    if ((await page.evaluate(() => document.documentElement.dataset['layout'])) !== 'compact') {
      await expect
        .poll(async () =>
          (await requestLog(page))
            .filter((entry) => entry.endpoint === 'listProjectlessChats')
            .map((entry) => entry.outcome)
            .includes('error'),
        )
        .toBe(true);
    }
    await page.waitForTimeout(300);
    await expect(feed(page)).toHaveCount(1);
    await expect(articles(page).last()).toBeVisible();
  });

  test('stopping a send before the server took it never overwrites what the user typed since', async ({
    page,
    scenario,
  }) => {
    await scenario.goto(CONVERSATION);
    await waitForTimeline(page);
    await send(page, 'first');
    await composer(page).fill('NEW TEXT');
    await composer(page).press('Escape');
    await expect(action(page)).toHaveAttribute('data-mode', 'send', { timeout: REPLY_TIMEOUT });
    // Whatever came back to the draft is with the new text, never instead of it.
    await expect(composer(page)).toHaveValue(/NEW TEXT/);
  });
});

// A new chat is a session (one chat, step 15): it starts with startProjectlessChat; its message goes once it opens.
test.describe('new chat', () => {
  test('leaving while the conversation is created never pulls the user back to it', async ({ page, scenario }) => {
    await scenario.goto('chat', endpoint('startProjectlessChat', 'slow'));
    test.skip(
      (await page.evaluate(() => document.documentElement.dataset['layout'])) === 'medium',
      'the conversation list is in a drawer on medium',
    );
    await openNewChat(page);
    await send(page, 'Brand new chat');
    await switchConversation(page, 'Markdown formatting tour');
    const formatting = new RegExp(`${paths.conversation(importedSessionId(MOCK_CONVERSATION_IDS.formatting))}$`);
    await expect(page).toHaveURL(formatting);
    const leftBy = await page.evaluate(() => Date.now());
    // The conversation is created (and starts) anyway …
    await expect
      .poll(async () => (await requestLog(page)).some((entry) => entry.endpoint === 'startProjectlessChat'), {
        timeout: 10_000,
      })
      .toBe(true);
    // … after the user left: the slow create (1.6 s) is what puts the leaving first. A loaded runner can take longer
    // than that to send and switch (WebKit in pnpm check:containers, 2026-11-19); the create then answered while the
    // user was still on the new chat, where being taken to it is right, so there is nothing to check here.
    const createdAt = (await requestLog(page)).find((entry) => entry.endpoint === 'startProjectlessChat')?.at ?? 0;
    test.skip(createdAt <= leftBy, 'the create answered before the user had left (a loaded runner)');
    // Its first message goes where the chat opens: the user left, so it never opened and nothing pulls them back.
    await page.waitForTimeout(500);
    // … but the user stays where they went, and that history entry is still theirs.
    await expect(page).toHaveURL(formatting);
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${paths.home()}(\\?.*)?$`));
  });

  test('a navigation the page has not shown yet still counts as leaving', async ({ page, scenario }) => {
    // React Router moves the browser to its new entry at once and renders the page for it in a transition, so a
    // create can resolve while the new-chat view is still mounted under its old key (webkit under load: the
    // previous test's flake). The browser's entry, moved here without the router, is where the user is.
    await scenario.goto('chat', endpoint('startProjectlessChat', 'slow'));
    await openNewChat(page);
    await send(page, 'Brand new chat');
    const elsewhere = paths.conversation(importedSessionId(MOCK_CONVERSATION_IDS.formatting));
    await page.evaluate((path) => {
      window.history.pushState({ usr: null, key: 'not-committed', idx: 99 }, '', path);
    }, elsewhere);
    await expect
      .poll(async () => (await requestLog(page)).some((entry) => entry.endpoint === 'startProjectlessChat'), {
        timeout: 10_000,
      })
      .toBe(true);
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(new RegExp(`${elsewhere}$`));
  });

  test('text typed while the conversation is created goes with the user to it', async ({ page, scenario }) => {
    await scenario.goto('chat', endpoint('startProjectlessChat', 'slow'));
    await openNewChat(page);
    await send(page, 'Brand new chat');
    await page.waitForTimeout(200);
    await composer(page).fill('Brand new chat and a follow-up I kept typing');
    await expect(page).toHaveURL(/\/chat\/(?!conv-)[^/?]+$/, { timeout: 10_000 });
    await waitForTimeline(page);
    await expect(composer(page)).toHaveValue('and a follow-up I kept typing');
  });
});
