/**
 * Reach in a real browser (capability group `reach`): deep links open the right screen (a conversation, a message,
 * a document) and anything else is the not-found page; Copy link on a message; a share POSTed to the installed app's share target lands in "Share to…" and starts a chat. Axe in light and dark.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { importedSessionId, MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { composer, revealInFeed } from '../chat/support.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, SAMPLE_PAGE } from './support.ts';

// The fixture chats are imported (the mock serves them as sessions): a link to a conversation lands on its session, the
// one chat's surface (/chat/<session id>).
const WELCOME_SESSION = importedSessionId(MOCK_CONVERSATION_IDS.welcome);

test.describe('deep links', () => {
  test.skip(!CAPABILITIES.reach.deepLinks, 'reach.deepLinks');

  test('a conversation link opens it; an unknown or foreign one is the not-found page', async ({ page, scenario }) => {
    await scenario.gotoPath(`/l/conversation/${MOCK_CONVERSATION_IDS.welcome}`);
    await expect(page).toHaveURL(new RegExp(`/chat/${WELCOME_SESSION}$`));
    await expect(composer(page)).toBeVisible();
    for (const path of ['/l/nope/1', '/l/conversation/a%2Fb', '/l/conversation']) {
      await scenario.gotoPath(path);
      await expect(page.getByText(en.shell.notFound.heading)).toBeVisible();
    }
  });

  test('a document link opens the document', async ({ page, scenario }) => {
    test.skip(!featureEnabled('documents'), 'documents');
    await scenario.gotoPath('/l/document/doc-weekly-sync');
    await expect(page).toHaveURL(/\/documents\/doc-weekly-sync/);
  });

  test('Copy link on a message copies its web link', async ({ page, scenario, context, browserName }) => {
    // Grant the clipboard where Playwright names it: Chromium both, WebKit reading only (writing needs no grant
    // there), Firefox neither (it refuses both names, and its clipboard works without them).
    const clipboard = { chromium: ['clipboard-read', 'clipboard-write'], webkit: ['clipboard-read'], firefox: [] };
    await context.grantPermissions(clipboard[browserName]);
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.welcome });
    const reply = await revealInFeed(page, page.locator('[role="feed"] > article').first());
    await reply.hover();
    await reply.getByRole('button', { name: en.ui.messageActions.more }).click();
    await page.getByRole('menuitem', { name: en.reach.link.copy }).click();
    await expect(page.getByText(en.reach.link.copied)).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    // The one chat names its session, which is what the import made of the conversation.
    expect(copied).toMatch(new RegExp(`/l/message/${WELCOME_SESSION}/[^/]+$`));
    // The copied link opens the same conversation.
    await scenario.gotoPath(new URL(copied).pathname);
    await expect(page).toHaveURL(new RegExp(`/chat/${WELCOME_SESSION}`));
    await expect(composer(page)).toBeVisible();
  });
});

test.describe('share target', () => {
  test.skip(!featureEnabled('chat'), 'chat');

  test('a share POSTed to the app lands in Share to…, and starts a chat with it', async ({
    page,
    scenario,
    a11y,
    browserName,
  }) => {
    test.skip(
      browserName === 'firefox',
      'Playwright’s Firefox never lets a service worker control a page (it registers and activates, but `controller` stays null after a reload, a navigation or location.reload()), and the share target is the worker’s',
    );
    await scenario.goto(SAMPLE_PAGE, null, { shareTarget: '' });
    await page.evaluate(() => navigator.serviceWorker.ready);
    // Once the worker controls the page, a multipart POST to the manifest's action is what the OS share sheet sends
    // (a form submit would not do: the app's CSP has `form-action 'none'`; the share sheet's navigation is not the
    // page's). The worker keeps it and redirects to the share page.
    await scenario.reload();
    expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
    const landed = await page.evaluate(async () => {
      const body = new FormData();
      body.set('title', 'Ferry timetable');
      body.set('text', 'The 8:15 now leaves at 8:05');
      body.set('url', 'https://example.com/ferries');
      const response = await fetch('/share-target', { method: 'POST', body });
      return response.url;
    });
    expect(landed).toMatch(/\/share\?id=/);
    const url = new URL(landed);
    await scenario.gotoPath(`${url.pathname}${url.search}&shareTarget`);
    const picker = page.locator('[data-ui="share-picker"]');
    await expect(picker.getByText('The 8:15 now leaves at 8:05')).toBeVisible();
    await a11y.expectNoViolations();
    await picker.getByRole('button', { name: new RegExp(en.reach.share.newChat.title) }).click();
    await expect(composer(page)).toHaveValue(/The 8:15 now leaves at 8:05/);
  });
});
