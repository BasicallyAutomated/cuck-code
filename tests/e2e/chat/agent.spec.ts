/**
 * The chat's agent controls in a real browser (config/capabilities.ts › chat: temporary, assistantPicker,
 * promptInsert, contextTools): a temporary chat from the new-chat page (the banner there and in the chat; never
 * listed), the custom-assistant picker, "/" inserting a saved prompt, the options menu's memory and knowledge rows on
 * an open chat (a session: they are saved on it, `updateCodeSession`) and the context meter heading that menu. axe in
 * each state.
 */
import type { Page } from '@playwright/test';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { SEED_PROMPTS } from '../../../src/mocks/agents.mock.ts';
import { MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { expect, test } from '../fixtures.ts';
import { composer, en, fill, requestLog, send, waitForTimeline } from './support.ts';

/** /chat with the new-chat composer (the compact layout shows the list there: New chat opens it). */
async function openNewChat(page: Page): Promise<void> {
  if ((await page.evaluate(() => document.documentElement.dataset['layout'])) === 'compact') {
    await page.getByRole('button', { name: en.chat.sidebar.newChat }).click();
  }
  await expect(composer(page)).toBeVisible();
}

test.describe('temporary chats', () => {
  test.skip(!CAPABILITIES.chat.temporary, 'chat.temporary is off');

  test('the toggle, its banner, and a conversation that is never listed', async ({ page, scenario, a11y }) => {
    await scenario.goto('chat');
    await openNewChat(page);
    const toggle = page.getByRole('button', { name: en.chat.agent.temporary.toggle });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(en.chat.agent.temporary.bannerOn)).toBeVisible();
    await a11y.expectNoViolations();
    await send(page, 'Plan a surprise party');
    // The chat is a session now (one chat, step 15): it opens on the one chat's surface, which says it is temporary.
    await expect(page.getByText(en.chat.agent.temporary.banner)).toBeVisible();
    const created = (await requestLog(page)).filter((entry) => entry.endpoint === 'startProjectlessChat');
    expect(created).toHaveLength(1);
    // The list never shows it: its title would be the message's words.
    await expect(page.getByRole('option', { name: /surprise party/i })).toHaveCount(0);
  });
});

test.describe('the assistant picker', () => {
  test.skip(!CAPABILITIES.chat.assistantPicker, 'chat.assistantPicker is off');

  test('offers the custom assistants on the new-chat page', async ({ page, scenario, a11y }) => {
    await scenario.goto('chat');
    await openNewChat(page);
    const picker = page.getByRole('combobox', { name: en.chat.agent.assistant.label });
    await expect(picker).toContainText(en.chat.agent.assistant.default);
    await picker.click();
    const option = page.getByRole('option', { name: /Copy editor/ });
    await option.click();
    await expect(picker).toContainText('Copy editor');
    // Scan the settled page: the closing list fades out (its text mid-fade fails contrast) and its focus guards
    // stay until it has gone.
    await expect(option).toHaveCount(0);
    // The popup has finished closing (its focus guards go with it) before the scan.
    await expect(page.getByRole('listbox', { name: en.chat.agent.assistant.label })).toBeHidden();
    await a11y.expectNoViolations();
  });
});

test.describe('"/" prompts', () => {
  test.skip(!CAPABILITIES.chat.promptInsert, 'chat.promptInsert is off');

  test('typing "/" lists saved prompts; Enter inserts one', async ({ page, scenario, a11y }) => {
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.welcome });
    await waitForTimeline(page);
    const prompt = SEED_PROMPTS[1];
    await composer(page).click();
    await a11y.expectNoViolations();
    await composer(page).pressSequentially('/review');
    const popup = page.locator('[data-ui="suggestion-popup"]');
    await expect(popup).toContainText(prompt?.title ?? '');
    await composer(page).press('Enter');
    await expect(popup).toHaveCount(0);
    await expect(composer(page)).toHaveValue(prompt?.body ?? '');
  });
});

test.describe('tools', () => {
  test.skip(!CAPABILITIES.chat.contextTools, 'chat.contextTools is off');

  test('a knowledge base turned on in the options menu is saved on the chat', async ({ page, scenario, a11y }) => {
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.welcome });
    await waitForTimeline(page);
    // The tools are in the composer's options menu, the knowledge bases a level down (A2.40).
    await page.locator('[data-ui="composer-menu-trigger"]').click();
    await expect(page.getByRole('switch', { name: en.chat.agent.tools.useMemory })).toBeChecked();
    await page.getByRole('button', { name: new RegExp(en.chat.agent.tools.knowledgeGroup) }).click();
    const handbook = page.getByRole('switch', { name: 'Company handbook' });
    await expect(handbook).not.toBeChecked();
    await a11y.expectNoViolations();
    await handbook.click();
    await expect(handbook).toBeChecked();
    // The chat has the change before its next message (the session's settings, not the old conversation's context).
    await expect
      .poll(async () =>
        (await requestLog(page)).some((entry) => entry.endpoint === 'updateCodeSession' && entry.outcome === 'ok'),
      )
      .toBe(true);
    // Escape goes back from the knowledge bases to the menu, then closes it.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    // The menu says it is on, and the next message goes out on the chat.
    await page.locator('[data-ui="composer-menu-trigger"]').click();
    await expect(page.getByRole('button', { name: new RegExp(en.chat.agent.tools.knowledgeGroup) })).toContainText(
      fill(en.chat.agent.tools.onCount, { count: 1 }),
    );
    await page.keyboard.press('Escape');
    await send(page, 'How much leave do I get?');
    await expect(page.locator('[role="feed"] > article').last()).toBeVisible({ timeout: 15_000 });
  });
});

test.describe('the context meter', () => {
  test.skip(!CAPABILITIES.chat.usage, 'chat.usage is off');

  test('the context meter heads the options menu of an open chat', async ({ page, scenario }) => {
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.welcome });
    await waitForTimeline(page);
    // Not a chip on the composer: the menu's read-only header ("12% of 200,000"), read from the newest reply's calls.
    await page.locator('[data-ui="composer-menu-trigger"]').click();
    const meter = page.locator('[data-ui="composer-menu-context"]');
    await expect(meter).toBeVisible();
    await expect(meter).toContainText(/\d\s?%/);
  });
});
