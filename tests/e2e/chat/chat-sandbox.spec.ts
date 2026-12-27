/**
 * A Chat-tab chat chooses how its commands run, as a project's chat does (2026-12-11): its header's Session settings offers the same three ways (sandboxed without the internet, with it, or free)
 * and saves the choice on the chat (`updateCodeSession { commands }`); it holds for the commands it runs in the project
 * it works in ("Works in").
 */
import { expect, test } from '../fixtures.ts';
import { MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { en, requestLog, waitForTimeline } from './support.ts';

const limits = en.code.agent.limits;

test.describe('a chat with no project: how its commands run', () => {
  test('offers sandboxed or free in Session settings, and saves the pick on the chat', async ({ page, scenario }) => {
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.welcome });
    await waitForTimeline(page);
    test.skip(
      (await page.evaluate(() => document.documentElement.dataset['layout'])) === 'compact',
      'a phone: the same gear sits behind Chat options',
    );
    await page.getByRole('button', { name: limits.open }).click();
    const dialog = page.getByRole('dialog', { name: limits.title });
    const how = dialog.getByRole('radiogroup', { name: limits.commands });
    await expect(how.getByRole('radio')).toHaveCount(3);
    await how.getByRole('radio', { name: new RegExp(limits.modes.free.label.replace(/[()]/gu, '\\$&'), 'u') }).check();
    await dialog.getByRole('button', { name: limits.save }).click();
    await expect(page.getByText(limits.saved)).toBeVisible({ timeout: 15_000 });
    await expect(dialog).toBeHidden({ timeout: 15_000 });
    await expect
      .poll(async () =>
        (await requestLog(page)).some((entry) => entry.endpoint === 'updateCodeSession' && entry.outcome === 'ok'),
      )
      .toBe(true);
  });
});
