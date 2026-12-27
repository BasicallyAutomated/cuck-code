/**
 * The chat power features in a real browser (every project), on the one chat (an imported chat is a session): the
 * reasoning of a reply; stepping between the versions of the person's words (a regenerated reply is one: the import
 * makes it so) with the reply of each; files on a message opening in the image viewer; TeX as MathML; an edit that
 * takes the chat back and sends the new words in their place; the list's search, pinned group and context menu. Each
 * conversation state is checked with axe and the data-ui stamp in light and dark. (A turn keeps no sources or tool
 * calls of an old reply: the import does not carry them.)
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { expect, test } from '../fixtures.ts';
import {
  action,
  articles,
  composer,
  en,
  messageAt,
  requestLog,
  showConversationList,
  waitForNewestMessage,
  waitForTimeline,
} from './support.ts';

const FIXTURES = [
  MOCK_CONVERSATION_IDS.research,
  MOCK_CONVERSATION_IDS.versions,
  MOCK_CONVERSATION_IDS.attachments,
  MOCK_CONVERSATION_IDS.math,
] as const;

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`power feature states (${scheme})`, () => {
    test.use({ colorScheme: scheme });
    for (const conversationId of FIXTURES) {
      test(conversationId, async ({ page, scenario, a11y, dataUi }) => {
        await scenario.goto({ conversationId });
        await page.emulateMedia({ colorScheme: scheme });
        await waitForTimeline(page);
        await a11y.expectNoViolations();
        await dataUi.expectAllStamped();
      });
    }
  });
}

test('a reply shows its reasoning, which opens', async ({ page, scenario }) => {
  await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.research });
  await waitForTimeline(page);
  const reply = await messageAt(page, 2);
  const thinking = reply.getByRole('button', { name: /Thought for 6 seconds/ });
  await thinking.click();
  await expect(thinking).toHaveAttribute('aria-expanded', 'true');
  await expect(reply.getByText('They want two things', { exact: false })).toBeVisible();
});

test('stepping between the versions of the words swaps them with their reply', async ({ page, scenario }) => {
  test.skip(!CAPABILITIES.chat.branching, 'chat.branching is off');
  await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.versions });
  await waitForTimeline(page);
  await expect(articles(page).nth(1)).toContainText('Thermal');
  await articles(page).first().getByRole('button', { name: en.ui.branchNavigator.previous }).click();
  await expect(articles(page).nth(1)).toContainText('Glide');
  await articles(page).first().getByRole('button', { name: en.ui.branchNavigator.previous }).click();
  await expect(articles(page).nth(1)).toContainText('Drift');
});

test('an image a message carries opens in the viewer', async ({ page, scenario }) => {
  await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.attachments });
  await waitForTimeline(page);
  await articles(page)
    .first()
    .getByRole('button', { name: /onboarding-step-1\.png/ })
    .click();
  await expect(page.getByRole('dialog', { name: en.ui.lightbox.label })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('math renders as MathML', async ({ page, scenario }) => {
  await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.math });
  await waitForTimeline(page);
  await expect(articles(page).nth(1).locator('math[display="block"]')).toHaveCount(1);
  expect(await articles(page).nth(1).locator('math').count()).toBeGreaterThan(3);
});

test('editing a message takes the chat back and sends the new words in their place', async ({ page, scenario }) => {
  await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.formatting });
  await waitForNewestMessage(page);
  // The person's newest words: the chat opens at its newest page, whose first mounted row is not always theirs (a
  // phone mounts fewer rows).
  const yours = articles(page).filter({
    has: page.getByRole('heading', { level: 2, name: en.chatSurface.message.you, exact: true }),
  });
  const words = yours.last();
  const before = await words.getByRole('paragraph').first().innerText();
  // The compact layout folds Edit into the message's More menu (chat-ui MessageActions); elsewhere it is on the bar.
  if ((await page.evaluate(() => document.documentElement.dataset['layout'])) === 'compact') {
    await words.getByRole('button', { name: en.ui.messageActions.more }).click();
    await page.getByRole('menuitem', { name: en.ui.messageActions.edit }).click();
  } else {
    await words.hover();
    await words.getByRole('button', { name: en.ui.messageActions.edit }).click();
  }
  await expect(page.getByText(en.code.agent.editing.title)).toBeVisible();
  await expect(composer(page)).toBeFocused();
  await composer(page).fill('A name for the autumn release, please.');
  await action(page).click();
  // The new words take the old ones' place: the chat went back to before them.
  await expect(yours.last()).toContainText('A name for the autumn release, please.', { timeout: 15_000 });
  await expect(action(page)).toHaveAttribute('data-mode', 'send', { timeout: 30_000 });
  await expect(articles(page).filter({ hasText: before })).toHaveCount(0);
  const log = await requestLog(page);
  expect(log.find((entry) => entry.endpoint === 'rewindCodeSession')?.outcome).toBe('ok');
  expect(log.some((entry) => entry.endpoint === 'sendCodeMessage' && entry.outcome === 'ok')).toBe(true);
});

test('the list: pinned first, search on the server, a context menu on a row', async ({ page, scenario }) => {
  // The list is the sidebar on wide layouts and the page itself on phones.
  await scenario.goto('chat');
  const list = await showConversationList(page);
  await expect(list.getByRole('option').first()).toContainText('How far do swallows migrate?');
  await list.getByRole('option').first().click({ button: 'right' });
  const menu = page.getByRole('menu', { name: en.chat.sidebar.actions.label });
  await expect(menu).toBeVisible();
  await expect(page.getByRole('menuitem', { name: en.chat.sidebar.actions.unpin })).toBeVisible();
  await page.keyboard.press('Escape');
  // Typed once the menu has gone: while it is leaving (a sheet on a phone) the page behind it is inert, and text
  // typed into a field there goes nowhere.
  await expect(menu).toHaveCount(0);
  const search = page.getByRole('searchbox', { name: en.chat.sidebar.search.label });
  await search.fill('compound');
  await expect(search).toHaveValue('compound');
  await expect(page.getByRole('listbox', { name: en.chat.sidebar.search.results }).getByRole('option')).toHaveCount(1);
});
