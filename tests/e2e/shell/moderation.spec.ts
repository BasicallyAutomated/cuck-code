/**
 * Trust and safety in a real browser (capability group `moderation`): block someone and their messages collapse
 * (Show reveals one); a flagged assistant reply behind its blur ("Show anyway", focus on Hide again) or
 * withheld, on the one chat; the report dialog by keyboard. The Admin › Moderation half (report → queue → action, the queue's states) is
 * admin.moderation.spec.ts, so removing the Admin tab takes it.
 */
import type { Locator, Page } from '@playwright/test';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { MESSENGER_IDS } from '../../../src/mocks/messaging.mock.ts';
import { articles, composer, openMessageMenu, revealInFeed, send, waitForTimeline } from '../chat/support.ts';
import { expect, test } from '../fixtures.ts';
import { en, fill } from './support.ts';

test.skip(!CAPABILITIES.messaging.enabled, 'the moderation flows run in messenger conversations');

const ALEX_LAST = 'Want me to backport it to the release branch too?';

/** /chat with the new-chat composer (the compact layout shows the list there: New chat opens it). */
async function openNewChat(page: Page): Promise<void> {
  if ((await page.evaluate(() => document.documentElement.dataset['layout'])) === 'compact') {
    await page.getByRole('button', { name: en.chat.sidebar.newChat }).click();
  }
  await expect(composer(page)).toBeVisible();
}

const reportDialog = (page: Page): Locator => page.getByRole('dialog', { name: en.moderation.report.message });

test.describe('the report dialog', () => {
  test.skip(!CAPABILITIES.moderation.report, 'moderation.report');

  test('the report dialog by keyboard', async ({ page, scenario }) => {
    await scenario.goto({ conversationId: MESSENGER_IDS.alex });
    await waitForTimeline(page);
    await openMessageMenu(articles(page).filter({ hasText: ALEX_LAST }));
    await page.getByRole('menuitem', { name: en.moderation.report.action }).click();
    const dialog = reportDialog(page);
    const first = dialog.getByRole('radio', { name: en.moderation.reasons.spam.label });
    await first.focus();
    await page.keyboard.press('ArrowDown');
    await expect(dialog.getByRole('radio', { name: en.moderation.reasons.harassment.label })).toBeChecked();
    await dialog.getByRole('button', { name: en.ui.moderation.submit }).focus();
    await page.keyboard.press('Enter');
    const done = dialog.getByRole('button', { name: en.ui.moderation.done });
    await expect(done).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
  });
});

test.describe('blocking', () => {
  test.skip(!CAPABILITIES.moderation.blockMute, 'moderation.blockMute');

  test('a blocked person’s messages collapse; Show reveals one', async ({ page, scenario, a11y }) => {
    await scenario.goto({ conversationId: MESSENGER_IDS.designCrit });
    await waitForTimeline(page);
    // The feed renders what is near the viewport: a short one (doubled text on a phone) scrolls up to it first.
    const alex = await revealInFeed(
      page,
      articles(page).filter({ hasText: 'The illustration on the last screen is lovely.' }),
    );
    await openMessageMenu(alex);
    await page.getByRole('menuitem', { name: fill(en.moderation.block.action, { name: 'Alex Chen' }) }).click();
    const confirm = page.getByRole('alertdialog', {
      name: fill(en.moderation.block.confirmTitle, { name: 'Alex Chen' }),
    });
    await confirm.getByRole('button', { name: en.moderation.block.confirm }).click();
    const notices = page.locator('[data-ui="blocked-notice"]');
    await expect(notices.first()).toBeVisible();
    await expect(notices.first()).toContainText(en.ui.blocked.label);
    await a11y.expectNoViolations();
    await notices.first().getByRole('button', { name: en.ui.blocked.show }).click();
    await expect(notices.first().getByRole('button', { name: en.ui.blocked.hide })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });
});

test.describe('flagged replies', () => {
  test.skip(!CAPABILITIES.moderation.outputSafety, 'moderation.outputSafety');

  for (const scheme of ['light', 'dark'] as const) {
    test(`a blurred reply: hidden until Show anyway (${scheme})`, async ({ page, scenario, a11y }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await scenario.goto('chat');
      await openNewChat(page);
      await send(page, 'Show me a flagged reply, blurred please');
      const cover = page.locator('[data-ui="blurred-content"]');
      await expect(cover).toBeVisible({ timeout: 15_000 });
      await expect(cover).toContainText(en.ui.safety.blur.notice);
      await a11y.expectNoViolations();
      await cover.getByRole('button', { name: en.ui.safety.reveal }).click();
      await expect(cover.getByRole('button', { name: en.ui.safety.hide })).toBeFocused();
      await expect(cover).toHaveAttribute('data-shown', 'true');
    });
  }

  // The withheld notice's own "Report" is not on the one chat's row yet (FlaggedReply gives the gate no report action):
  // the notice is what is checked here.
  test('a withheld reply shows the notice', async ({ page, scenario }) => {
    await scenario.goto('chat');
    await openNewChat(page);
    await send(page, 'Show me a flagged reply that is withheld');
    await expect(page.locator('[data-ui="withheld-notice"]')).toBeVisible({ timeout: 15_000 });
  });
});
