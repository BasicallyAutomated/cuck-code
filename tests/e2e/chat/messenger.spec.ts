/**
 * Messenger mode in a real browser (every project): a direct conversation where the user posts, the other person
 * answers (the mock's simulation, over realtime), the user reacts and replies in a thread, and the receipt says Read;
 * offline → post → back online → delivered; `?to=` from the People tab; the list's sections and the notification an
 * unread answer raises. Each state is checked with axe and the data-ui stamp, in light and dark.
 */
import type { Locator, Page } from '@playwright/test';
import { paths } from '../../../src/app/route-paths.ts';
import { MESSENGER_ANSWERS, MESSENGER_IDS, MESSENGER_TIMING } from '../../../src/mocks/messaging.mock.ts';
import { endpoint } from '../../harness/scenario.ts';
import { expect, test } from '../fixtures.ts';
import {
  articles,
  composer,
  en,
  feed,
  historyPushes,
  recordHistoryPushes,
  requestLog,
  revealConversation,
  revealInFeed,
  send,
  showConversationList,
  switchConversation,
  waitForTimeline,
} from './support.ts';

const delivery = (article: Locator): Locator => article.locator('[data-ui="delivery-status"]');

/** The thread panel: beside the conversation on wide layouts, a sheet elsewhere. */
const threadPanel = (page: Page): Locator => page.locator('[data-ui="thread-panel"]');

/** Brings a row's quiet controls in (hover on desktop; touch screens always show them). */
async function engage(article: Locator): Promise<void> {
  await article.hover();
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`messenger states (${scheme})`, () => {
    test.use({ colorScheme: scheme });
    for (const conversationId of [
      MESSENGER_IDS.alex,
      MESSENGER_IDS.priya,
      MESSENGER_IDS.general,
      MESSENGER_IDS.launch,
    ]) {
      test(conversationId, async ({ page, scenario, a11y, dataUi }) => {
        await scenario.goto({ conversationId });
        await waitForTimeline(page);
        await a11y.expectNoViolations();
        await dataUi.expectAllStamped();
      });
    }

    test('thread panel and offline banner', async ({ page, scenario, a11y, dataUi }) => {
      await scenario.goto({ conversationId: MESSENGER_IDS.general });
      await waitForTimeline(page);
      // A mention of a participant ("@robin", the newest message) stands out; its text reads as written.
      const mention = articles(page)
        .last()
        .locator('span', { hasText: /^@robin$/ });
      await expect(mention).toHaveCount(1);
      expect(await mention.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(
        'rgba(0, 0, 0, 0)',
      );
      // The thread's root may be above the view: scroll up to it like a reader.
      const chip = await revealInFeed(page, feed(page).getByRole('button', { name: /^3 replies/ }));
      await chip.click();
      await expect(threadPanel(page)).toBeVisible();
      await expect(threadPanel(page)).toContainText('Added it after the launch.');
      await a11y.expectNoViolations();
      await dataUi.expectAllStamped();
      await page.evaluate(() => window.__app?.simulateConnection?.(false));
      await page.keyboard.press('Escape');
      await expect(page.getByRole('region', { name: en.ui.banner.offline.title })).toBeVisible();
      await a11y.expectNoViolations();
    });
  });
}

test('direct message: post → an answer arrives → react → reply in a thread → Read', async ({ page, scenario }) => {
  await scenario.goto({ conversationId: MESSENGER_IDS.alex });
  await waitForTimeline(page);
  // Eight messages (the feed renders those in view; each says where it is in the conversation).
  await expect(articles(page).last()).toHaveAttribute('aria-setsize', '8');
  await send(page, 'Yes please, backport it.');

  // The post goes out at once and is read; Alex types, then answers.
  const mine = articles(page).filter({ hasText: 'Yes please, backport it.' });
  await expect(delivery(mine)).toContainText(en.ui.chat.delivery.read);
  const answer = articles(page).filter({ hasText: MESSENGER_ANSWERS[0] ?? '' });
  await expect(answer).toHaveCount(1, { timeout: 10_000 });

  // React to the answer with the picker.
  await engage(answer);
  await answer.getByRole('button', { name: en.ui.chat.reactions.add }).click();
  await page.getByRole('grid').getByRole('button').first().click();
  await expect(answer.locator('[data-ui="reaction-bar"] [aria-pressed="true"]')).toHaveCount(1);

  // Reply to it in a thread.
  await engage(answer);
  await answer.getByRole('button', { name: en.ui.messageActions.more }).click();
  await page.getByRole('menuitem', { name: en.chat.messenger.actions.thread }).click();
  await expect(threadPanel(page)).toBeVisible();
  const reply = threadPanel(page).getByRole('textbox', { name: en.chat.messenger.thread.composer });
  await reply.fill('Thanks, merging now.');
  await reply.press('Enter');
  if ((await reply.getAttribute('enterkeyhint')) === 'enter') {
    await threadPanel(page).locator('[data-ui="composer-action"]').click();
  }
  await expect(threadPanel(page)).toContainText('Thanks, merging now.');
  // A phone's thread is a sheet over the conversation: closed, the chip under the answer counts the reply.
  if ((await page.locator('html').getAttribute('data-layout')) !== 'expanded') await page.keyboard.press('Escape');
  await expect(answer.getByRole('button', { name: /^1 reply/ })).toBeVisible();

  // The user's message still says it was read.
  await expect(delivery(mine)).toContainText(en.ui.chat.delivery.read);
});

test('opening the thread pane from the newest message keeps the conversation following its end', async ({
  page,
  scenario,
}) => {
  await scenario.goto({ conversationId: MESSENGER_IDS.alex });
  await waitForTimeline(page);
  test.skip(
    (await page.locator('html').getAttribute('data-layout')) !== 'expanded',
    'the pane beside the conversation is the expanded layout (elsewhere the thread is a sheet over it)',
  );
  const scroller = feed(page).locator('xpath=ancestor::*[@data-virtuoso-scroller][1]');
  const distanceToEnd = (): Promise<number> =>
    scroller.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight);
  await expect.poll(distanceToEnd).toBeLessThanOrEqual(1);

  // Through the newest message's menu (a popup in a portal: its focus and keys are not the timeline's).
  const newest = articles(page).last();
  await engage(newest);
  await newest.getByRole('button', { name: en.ui.messageActions.more }).click();
  await page.getByRole('menuitem', { name: en.chat.messenger.actions.thread }).click();
  await expect(threadPanel(page)).toBeVisible();
  // The conversation narrowed and its rows re-wrapped taller: still at its end, still following.
  await expect.poll(distanceToEnd).toBeLessThanOrEqual(1);
  await expect(page.getByRole('button', { name: en.chat.timeline.jumpToLatest })).toHaveCount(0);
  const before = Number(await articles(page).last().getAttribute('aria-setsize'));
  await page.evaluate(() => window.__app?.simulateIncoming?.('dm-alex'));
  await expect(articles(page).last()).toHaveAttribute('aria-setsize', String(before + 1));
  await expect.poll(distanceToEnd).toBeLessThanOrEqual(1);
});

test('offline: a post waits (Sending…), then goes when the connection is back (Delivered)', async ({
  page,
  scenario,
}) => {
  await scenario.goto({ conversationId: MESSENGER_IDS.priya });
  await waitForTimeline(page);
  await page.evaluate(() => window.__app?.simulateConnection?.(false));
  await expect(page.getByRole('region', { name: en.ui.banner.offline.title })).toBeVisible();
  await send(page, 'Sending this while offline.');
  const mine = articles(page).filter({ hasText: 'Sending this while offline.' });
  await expect(delivery(mine)).toContainText(en.ui.chat.delivery.sending);
  await page.waitForTimeout(1_000);
  await expect(delivery(mine)).toContainText(en.ui.chat.delivery.sending);

  await page.evaluate(() => window.__app?.simulateConnection?.(true));
  await expect(page.getByRole('region', { name: en.ui.banner.offline.title })).toHaveCount(0);
  await expect(delivery(mine)).toContainText(
    new RegExp(`${en.ui.chat.delivery.delivered}|${en.ui.chat.delivery.read}`),
  );
});

test('a refused post fails with Retry', async ({ page, scenario }) => {
  await scenario.goto({ conversationId: MESSENGER_IDS.alex }, endpoint('postMessage', 'error'));
  await waitForTimeline(page);
  await send(page, 'This one is refused.');
  const mine = articles(page).filter({ hasText: 'This one is refused.' });
  await expect(delivery(mine)).toContainText(en.ui.chat.delivery.failed);
  await expect(mine.getByRole('button', { name: en.ui.chat.delivery.retry })).toBeVisible();
});

test('New message: pick two people, name the group, and it opens', async ({ page, scenario, a11y }) => {
  await scenario.goto('chat');
  await showConversationList(page);
  // New message sits at the top of the list's Messages view (A2.40).
  await page
    .getByRole('button', { name: new RegExp(`^${en.chat.sidebar.views.messages}`) })
    .filter({ visible: true })
    .click();
  await page.getByRole('button', { name: en.chat.messenger.sidebar.newMessage }).filter({ visible: true }).click();
  const dialog = page.getByRole('dialog', { name: en.chat.messenger.newMessage.title });
  await expect(dialog).toBeVisible();
  const people = dialog.getByRole('combobox', { name: en.chat.messenger.newMessage.people });
  // It opens on its first step: who to write to.
  await expect(people).toBeFocused();
  await people.fill('Mateo');
  await page.getByRole('option', { name: /Mateo García/ }).click();
  await people.fill('Aiko');
  await page.getByRole('option', { name: /Aiko Tanaka/ }).click();
  await dialog.getByRole('textbox', { name: en.chat.messenger.newMessage.groupName }).fill('Design sync');
  // The suggestions closed when focus left the field: check the dialog as the user now sees it.
  await expect(page.getByRole('option', { name: /Aiko Tanaka/ })).toHaveCount(0);
  await a11y.expectNoViolations();
  await dialog.getByRole('button', { name: en.chat.messenger.newMessage.create }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Design sync' })).toBeVisible();
  await expect(composer(page)).toBeFocused();
});

test('`?to=` from the People tab opens (or starts) the direct conversation', async ({ page, scenario }) => {
  await scenario.goto('chat', undefined, { to: 'person-mateo' });
  await expect(page.getByRole('heading', { level: 1, name: 'Mateo García' })).toBeVisible();
  await expect(composer(page)).toBeFocused();
  expect(new URL(page.url()).searchParams.get('to')).toBeNull();
});

test('the list has kind sections; an unread answer elsewhere raises a notification', async ({ page, scenario }) => {
  const bell = page
    .getByRole('button', {
      name: new RegExp(`^(${en.shell.notifications.open}|${en.shell.notifications.openRail})$`),
    })
    .filter({ visible: true });
  // The bell is in the page header on every layout (A2.40): an icon button's count.
  const forms = en.ui.countBadge.unread;
  const alex = paths.conversation(MESSENGER_IDS.alex);
  await recordHistoryPushes(page);
  // The user must leave before Alex answers (MESSENGER_TIMING.answerMs after the post), so the answer stays unread
  // and becomes a notification. An engine under load can take longer than that to send and leave; then Alex's
  // answer was read on arrival, a different case, and the attempt is made again (at most 3). When the user left is
  // when the router first went elsewhere, on the page's clock.
  for (let attempt = 1; ; attempt++) {
    await scenario.goto({ conversationId: MESSENGER_IDS.alex });
    await waitForTimeline(page);
    const layout = await page.locator('html').getAttribute('data-layout');
    await expect(bell).toHaveAccessibleDescription(forms.other.replace('{count}', '2'));
    // Where the list stands beside the conversation (expanded), the user has the next one in sight before posting:
    // leaving is then one click, quick enough on a loaded engine too.
    const destination = layout === 'expanded' ? await revealConversation(page, 'Design crit') : null;
    await send(page, 'Can you also update the changelog?');
    if (destination === null) await switchConversation(page, 'Design crit');
    else await destination.click();
    // Phones show the list instead of a conversation: back to it.
    if (layout === 'compact') await page.getByRole('button', { name: en.chat.thread.back }).click();
    // The post settled (the request log, on the page's clock): the simulated answer is timed from it.
    await expect
      .poll(async () => (await requestLog(page)).some((entry) => entry.endpoint === 'postMessage'))
      .toBe(true);
    const postedAt = (await requestLog(page)).find((entry) => entry.endpoint === 'postMessage')?.at ?? 0;
    // This load opened on Alex's conversation: the first entry pushed elsewhere is the user leaving.
    const left = (await historyPushes(page)).find((entry) => entry.url !== alex)?.at;
    if (left !== undefined && left - postedAt < MESSENGER_TIMING.answerMs - 500) {
      // Read before the list is shown: on medium its drawer is modal, and the header's bell is behind it.
      await expect(bell).toHaveAccessibleDescription(forms.other.replace('{count}', '3'), { timeout: 15_000 });
      break;
    }
    expect(attempt, 'the user could not leave before Alex answered, on every attempt').toBeLessThan(3);
  }
  // Each section's heading is drawn above its first row (the list is virtualized: brought into view first).
  const list = await showConversationList(page);
  await revealConversation(page, /Alex Chen/);
  await expect(list).toContainText(en.chat.messenger.sidebar.sections.direct);
  await revealConversation(page, /general/);
  await expect(list).toContainText(en.chat.messenger.sidebar.sections.channels);
  await expect(await revealConversation(page, /Alex Chen/)).toContainText('1');
});
