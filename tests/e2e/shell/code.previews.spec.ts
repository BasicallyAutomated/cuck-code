/**
 * The Code tab's Previews panel (A2c.7's walk; A2c.1, A2c.3–A2c.5): on a desktop (the bottom panel's tab) and on a
 * phone (a sheet from the section above the agent), in its four states, with axe; then its dialogs on the populated
 * project — the live preview's set-up, the share dialog, and the publish dialog's check, versions (make one live) and
 * comparison. The whole stack (proxy, opaque origin, game servers) is proven by scripts/verify/previews.ts.
 */
import type { Locator, Page } from '@playwright/test';
import { paths } from '../../../src/app/route-paths.ts';
import { CODE_CHOICES_PARAM, CODE_OPEN_PARAM, CODE_PROJECT_PARAM } from '../../../src/features/code/params.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import { MOCK_CHOICE_ID, MOCK_PAGE_ID } from '../../../src/mocks/previews.mock.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, isCompact, STATES } from './support.ts';

const copy = en.code.previews;
const url = (mock: string): string =>
  `${paths.route('code')}?${new URLSearchParams({ [CODE_PROJECT_PARAM]: SAMPLE_PROJECT_ID, mock }).toString()}`;

/** Opens the panel: the bottom panel's tab on a wide layout, the sheet on a phone. */
async function openPanel(page: Page): Promise<void> {
  await expect(page.locator('h1')).toHaveText('tiny-math', { timeout: 15_000 });
  if (await isCompact(page)) {
    await page.getByRole('button', { name: copy.label, exact: true }).click();
    await expect(page.getByRole('dialog', { name: copy.label })).toBeVisible();
  } else {
    // By keyboard: the panel's resize handle overlaps the tab row's top edge, so a pointer click lands on it.
    const tab = page.getByRole('tablist', { name: en.code.panel.label }).getByRole('tab', { name: copy.label });
    await tab.focus();
    await page.keyboard.press('Enter');
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  }
}

const region = (page: Page) => page.getByRole('region', { name: copy.region }).last();

test.describe('code · previews', () => {
  test.skip(!featureEnabled('code'), 'the code feature is disabled in config/features.ts');

  for (const state of STATES) {
    test(`panel · ${state}`, async ({ page, scenario, a11y, cspViolations }, info) => {
      await scenario.gotoPath(url(`getPreviews:${state}`));
      await openPanel(page);
      const panel = region(page);
      await expect(panel).toHaveAttribute('aria-busy', state === 'loading' ? 'true' : 'false');
      if (state === 'error') await expect(panel.getByRole('alert').first()).toContainText(copy.errorTitle);
      if (state === 'empty') {
        await expect(panel.getByText(copy.pages.none)).toBeVisible();
        await expect(panel.getByRole('button', { name: copy.live.setUp })).toBeVisible();
      }
      if (state === 'populated') {
        await expect(panel.getByText('Harbor Run')).toBeVisible();
        await expect(panel.getByText('Port 5173')).toBeVisible();
        await expect(panel.getByText('Version 2 is live')).toBeVisible();
      }
      await cspViolations.ignoringScreenshotArtifacts(() =>
        page.screenshot({ path: info.outputPath(`previews-${state}.png`), fullPage: true }),
      );
      if (state !== 'loading') await a11y.expectNoViolations();
    });
  }

  test('dialogs: set up, share, publish (check, make live, compare)', async ({
    page,
    scenario,
    cspViolations,
  }, info) => {
    await scenario.gotoPath(url('populated'));
    await openPanel(page);
    const panel = region(page);

    await panel.getByRole('button', { name: copy.live.edit }).click();
    const live = page.getByRole('dialog', { name: copy.live.dialogTitle });
    await expect(live.getByRole('textbox', { name: copy.live.commandLabel })).toHaveValue(/npm run dev/);
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: info.outputPath('dialog-live.png') }),
    );
    await live.getByRole('button', { name: copy.live.save }).click();
    await expect(page.getByText(copy.live.saved)).toBeVisible();

    await panel
      .getByRole('listitem')
      .filter({ hasText: 'Harbor Run' })
      .getByRole('button', { name: copy.share.action })
      .click();
    const share = page.getByRole('dialog', { name: copy.share.title });
    await expect(share.getByRole('radio', { name: new RegExp(copy.share.password) })).toBeChecked();
    await share.getByRole('radio', { name: new RegExp(`^${copy.share.public}`) }).check();
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: info.outputPath('dialog-share.png') }),
    );
    await share.getByRole('button', { name: copy.share.save }).click();
    await expect(page.getByText(copy.share.saved)).toBeVisible();
    // From here on by keyboard: the two "saved" toasts can sit over the bottom panel and the publish dialog's buttons
    // when the room is short (200% text, the agent column holding it since A2.40), and the pointer resting on one
    // keeps it there.
    const press = async (target: Locator): Promise<void> => {
      await target.focus();
      await page.keyboard.press('Enter');
    };
    await press(panel.getByRole('button', { name: copy.pages.newVersion }));
    const publish = page.getByRole('dialog', { name: /Publish “Harbor Run”/ });
    await expect(publish.getByRole('button', { name: copy.publish.publish })).toBeDisabled();
    await press(publish.getByRole('button', { name: copy.publish.check }));
    await expect(publish.getByText(copy.publish.works)).toBeVisible();
    await expect(publish.getByRole('button', { name: copy.publish.publish })).toBeEnabled();
    await press(publish.getByRole('button', { name: copy.publish.makeLive }).first());
    await expect(page.getByText(/Version \d is live/).first()).toBeVisible();
    // The version made live wears the Live badge in the dialog at once.
    await expect(
      publish.getByRole('listitem').filter({ hasText: 'Version 3' }).getByText(copy.publish.live, { exact: true }),
    ).toBeVisible();
    await press(publish.getByRole('button', { name: copy.publish.compare, exact: true }));
    await expect(publish.getByText('1 file added')).toBeVisible();
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: info.outputPath('dialog-publish.png'), fullPage: true }),
    );
  });

  // A2c.6: a session's Choices page, in its four states, and the pick going back (the mock records it).
  const choices = en.code.choices;
  const choicesUrl = (mock: string): string =>
    `${paths.route('code')}?${new URLSearchParams({ [CODE_CHOICES_PARAM]: MOCK_CHOICE_ID, mock }).toString()}`;

  for (const state of STATES) {
    test(`choices · ${state}`, async ({ page, scenario, a11y, cspViolations }, info) => {
      await scenario.gotoPath(choicesUrl(`getChoices:${state}`));
      const region = page.getByRole('region', { name: choices.region });
      await expect(region).toHaveAttribute('aria-busy', state === 'loading' ? 'true' : 'false', { timeout: 15_000 });
      if (state === 'error') await expect(region.getByRole('alert').first()).toContainText(choices.errorTitle);
      if (state === 'empty') await expect(region.getByText(/You picked/)).toBeVisible();
      if (state === 'populated') {
        await expect(region.getByRole('list', { name: choices.optionsLabel }).getByRole('listitem')).toHaveCount(3);
        await expect(region.getByRole('button', { name: choices.pick })).toHaveCount(3);
        await expect(region.getByRole('button', { name: choices.openPage })).toHaveCount(1);
      }
      await cspViolations.ignoringScreenshotArtifacts(() =>
        page.screenshot({ path: info.outputPath(`choices-${state}.png`), fullPage: true }),
      );
      if (state !== 'loading') await a11y.expectNoViolations();
    });
  }

  test('choices: the pick goes back, and the card shows what was picked', async ({
    page,
    scenario,
    cspViolations,
  }, info) => {
    await scenario.gotoPath(choicesUrl('populated'));
    const region = page.getByRole('region', { name: choices.region });
    await region
      .getByRole('listitem')
      .filter({ hasText: 'Crossing docks' })
      .getByRole('button', { name: choices.pick })
      .click();
    await expect(page.getByText(choices.sent, { exact: true })).toBeVisible();
    await expect(region.getByText('You picked “Crossing docks”')).toBeVisible();
    await expect(region.getByRole('button', { name: choices.pick })).toHaveCount(0);
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: info.outputPath('choices-picked.png'), fullPage: true }),
    );
  });

  // A2c.5: the signed-in landing a share link's private notice points at.
  const shared = en.code.sharedOpen;
  const openUrl = (mock: string): string =>
    `${paths.route('code')}?${new URLSearchParams({ [CODE_OPEN_PARAM]: `p:${MOCK_PAGE_ID}`, mock }).toString()}`;

  test('shared link · a named person gets the open button; a refused one gets the private notice', async ({
    page,
    scenario,
    a11y,
    cspViolations,
  }, info) => {
    await scenario.gotoPath(openUrl('populated'));
    await expect(page.getByRole('button', { name: shared.open })).toBeVisible({ timeout: 15_000 });
    await a11y.expectNoViolations();
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: info.outputPath('shared-open.png'), fullPage: true }),
    );
    await scenario.gotoPath(openUrl('openBuild:error'));
    await expect(page.getByText(shared.privateTitle)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: shared.open })).toHaveCount(0);
    await a11y.expectNoViolations();
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: info.outputPath('shared-private.png'), fullPage: true }),
    );
  });
});
