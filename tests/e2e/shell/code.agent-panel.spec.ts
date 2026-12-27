/**
 * The Code tab's agent panel is the chat alone, with its other sections as tabs (a drop-down menu on a phone):
 *  - the chat fills the panel (the composer sits at its foot, the transcript takes the rest);
 *  - the crew gets a tab when subagents start, with a badge for the ones working; choosing it shows the crew in place
 *    of the chat, and "Chat" goes back (the arrow keys move between tabs on a desktop);
 *  - on a phone the same sections are one menu button named for the shown section.
 */
import { paths } from '../../../src/app/route-paths.ts';
import { CODE_PROJECT_PARAM } from '../../../src/features/code/params.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, isCompact, openAgentSection } from './support.ts';

const copy = en.code;
const tabs = copy.agent.tabs;
const url = `${paths.route('code')}?${new URLSearchParams({ [CODE_PROJECT_PARAM]: SAMPLE_PROJECT_ID }).toString()}`;

test.describe('code: the agent panel as one chat with sections', () => {
  test.skip(!featureEnabled('code'), 'the code feature is disabled in config/features.ts');

  test('the chat fills the panel; the crew is a tab with a badge, and Chat goes back', async ({
    page,
    scenario,
    a11y,
  }) => {
    test.setTimeout(90_000);
    await scenario.gotoPath(url);
    test.skip(await isCompact(page), 'the phone workspace has its own sections (code.phone.spec.ts)');
    await expect(page.locator('h1')).toHaveText('tiny-math', { timeout: 15_000 });
    const show = page.getByRole('button', { name: copy.workspace.showAgent });
    if ((await show.count()) > 0) await show.click();
    const composer = page.getByRole('textbox', { name: copy.agent.composer.cuck });
    await expect(composer).toBeEnabled({ timeout: 15_000 });

    // The chat takes the panel's height: the transcript region is most of it.
    const pane = page.locator('[data-ui="code-pane"]').filter({ has: composer });
    const transcript = page.getByRole('region', { name: copy.agent.transcript });
    const paneBox = await pane.boundingBox();
    const transcriptBox = await transcript.boundingBox();
    expect(transcriptBox?.height ?? 0).toBeGreaterThan((paneBox?.height ?? 1) * 0.5);

    await composer.fill('split this across subagents');
    await expect(
      page.locator('[data-ui="agent-composer"]').getByRole('button', { name: en.ui.chat.sendSlot.send }),
    ).toBeEnabled();
    await composer.press('Enter');

    await openAgentSection(page, copy.crew.label);
    await expect(page.locator('[data-ui="crew-bar"]')).toContainText('6 subagents', { timeout: 20_000 });
    // A badge says how many are working or waiting on you: on the crew's tab, or in the menu entry when the column
    // is narrow. Back to the chat by Home on the tabs, or by the menu.
    const tablist = page.getByRole('tablist', { name: tabs.label });
    if ((await tablist.count()) > 0) {
      const crewTab = tablist.getByRole('tab', { name: new RegExp(copy.crew.label) });
      await expect(crewTab).toContainText(/\d/);
      await crewTab.focus();
      await page.keyboard.press('Home');
      await expect(tablist.getByRole('tab', { name: new RegExp(tabs.chat) })).toHaveAttribute('aria-selected', 'true');
    } else {
      await page.locator('[data-ui="panel-tabs-menu"] button').click();
      await expect(page.getByRole('menuitem', { name: new RegExp(copy.crew.label) })).toContainText(/\d/);
      await page.getByRole('menuitem', { name: new RegExp(tabs.chat) }).click();
    }
    await expect(composer).toBeVisible();
    await a11y.expectNoViolations();
  });

  test('narrow: the sections stay reachable, as tabs or as one menu', async ({ page, scenario }) => {
    await page.setViewportSize({ width: 820, height: 700 });
    await scenario.gotoPath(url);
    test.skip(await isCompact(page), 'the phone workspace has its own sections (code.phone.spec.ts)');
    await expect(page.locator('h1')).toHaveText('tiny-math', { timeout: 15_000 });
    const show = page.getByRole('button', { name: copy.workspace.showAgent });
    if ((await show.count()) > 0) await show.click();
    await expect(
      page.getByRole('tablist', { name: tabs.label }).or(page.locator('[data-ui="panel-tabs-menu"] button')),
    ).toBeVisible();
  });
});
