/**
 * The chat's agent opens and closes the workspace's panels (2026-12-11): the mock agent's calls
 * `show_panel`, and the project's page moves its panels as the reply arrives — the bottom panel opens on Tests, a
 * side-bar view comes up, and "close" puts a panel away.
 */
import type { Page } from '@playwright/test';
import { paths } from '../../../src/app/route-paths.ts';
import { CODE_PROJECT_PARAM } from '../../../src/features/code/params.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import { AGENT_SCRIPT } from '../../../src/mocks/code/script.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, isCompact } from './support.ts';

const copy = en.code;
const projectUrl = (): string =>
  `${paths.route('code')}?${new URLSearchParams({ [CODE_PROJECT_PARAM]: SAMPLE_PROJECT_ID }).toString()}`;

async function say(page: Page, words: string, reply: string): Promise<void> {
  const composer = page.getByRole('textbox', { name: copy.agent.composer.cuck });
  await expect(composer).toBeEnabled({ timeout: 15_000 });
  await composer.fill(words);
  await expect(
    page.locator('[data-ui="agent-composer"]').getByRole('button', { name: en.ui.chat.sendSlot.send }),
  ).toBeEnabled();
  await composer.press('Enter');
  await expect(page.getByText(reply).last()).toBeVisible({ timeout: 20_000 });
}

test.describe('code: the agent opens and closes panels', () => {
  test.skip(!featureEnabled('code'), 'the code feature is disabled in config/features.ts');

  test('wide: the tests panel and a side-bar view open as the reply asks, and close', async ({ page, scenario }) => {
    test.setTimeout(90_000);
    await scenario.gotoPath(projectUrl());
    test.skip(await isCompact(page), 'the phone workspace has no side bar or bottom panel');
    const show = page.getByRole('button', { name: copy.workspace.showAgent });
    await expect(
      page.getByRole('button', {
        name: new RegExp(`^(${copy.workspace.showAgent}|${copy.workspace.hideAgent})$`, 'u'),
      }),
    ).toBeVisible();
    if ((await show.count()) > 0) await show.click();
    const script = AGENT_SCRIPT.showPanel;
    const bottom = page.getByRole('tablist', { name: copy.panel.label });

    // Closed by the person first, so opening is the agent's doing.
    const hide = page.getByRole('button', { name: copy.panel.hide });
    if ((await hide.count()) > 0) await hide.first().click();
    await expect(bottom).toHaveCount(0);
    await say(page, 'show the tests panel', script.opened('tests'));
    await expect(bottom.getByRole('tab', { name: new RegExp(copy.panel.tests, 'u') })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    await say(page, 'close the tests panel', script.closed('tests'));
    await expect(bottom).toHaveCount(0);
    await expect(page.getByRole('button', { name: copy.panel.show })).toBeVisible();

    const sidebar = page.getByRole('tablist', { name: copy.sidebar.label });
    await say(page, 'show the search panel', script.opened('search'));
    await expect(sidebar.getByRole('tab', { name: copy.sidebar.search })).toHaveAttribute('aria-selected', 'true');
  });
});
