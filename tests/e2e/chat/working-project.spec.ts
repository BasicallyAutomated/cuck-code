/**
 * Where a Chat-tab chat works, in a real browser (2026-12-11): the open chat's header has "Works in",
 * which starts at "No project"; picking one of the person's projects saves it on the chat (`updateCodeSession
 * { workingProjectId }`) and the header says so; "No project" puts it back. axe with the picker settled.
 */
import { expect, test } from '../fixtures.ts';
import { MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { en, requestLog, waitForTimeline } from './support.ts';

test.describe('a chat with no project: Works in', () => {
  test('picks a project to work in, and back to none', async ({ page, scenario, a11y }) => {
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.welcome });
    await waitForTimeline(page);
    test.skip(
      (await page.evaluate(() => document.documentElement.dataset['layout'])) === 'compact',
      'a phone: the header’s pickers are icons (the same picker)',
    );
    const label = en.chat.workingProject.label;
    const picker = page.getByRole('combobox', { name: label });
    await expect(picker).toContainText(en.chat.workingProject.none);
    await picker.click();
    const listbox = page.getByRole('listbox', { name: label });
    const options = listbox.getByRole('option');
    await expect(options.nth(1)).toBeVisible();
    const name = ((await options.nth(1).getAttribute('aria-label')) ?? (await options.nth(1).innerText()))
      .split('\n')[0]
      ?.trim();
    expect(name).toBeTruthy();
    await options.nth(1).click();
    expect(name).toMatch(/^In /u);
    await expect(picker).toContainText(name ?? '');
    await expect
      .poll(async () =>
        (await requestLog(page)).some((entry) => entry.endpoint === 'updateCodeSession' && entry.outcome === 'ok'),
      )
      .toBe(true);
    await expect(listbox).toBeHidden();
    await a11y.expectNoViolations();

    await picker.click();
    await page.getByRole('option', { name: new RegExp(en.chat.workingProject.none, 'u') }).click();
    await expect(picker).toContainText(en.chat.workingProject.none);
  });
});
