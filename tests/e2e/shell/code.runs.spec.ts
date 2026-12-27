/**
 * The Code tab's topology view (A4.4): on a desktop (the bottom panel's Runs tab) and on a phone (a sheet from the
 * section above the agent), in its four states, with axe; and its LIVE updates on the populated project — the second
 * client moves from starting to ready and the run to passed while the view is open, without a reload. The run itself
 * (real sandboxes, a paired worker, the teardown) is proven by scripts/verify/runs.ts.
 */
import type { Page } from '@playwright/test';
import { paths } from '../../../src/app/route-paths.ts';
import { CODE_PROJECT_PARAM } from '../../../src/features/code/params.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, isCompact, STATES } from './support.ts';

const copy = en.code.runs;
const url = (mock: string): string =>
  `${paths.route('code')}?${new URLSearchParams({ [CODE_PROJECT_PARAM]: SAMPLE_PROJECT_ID, mock }).toString()}`;

/** Opens the view: the bottom panel's tab on a wide layout, the sheet on a phone. */
async function openView(page: Page): Promise<void> {
  await expect(page.locator('h1')).toHaveText('tiny-math', { timeout: 15_000 });
  if (await isCompact(page)) {
    await page.getByRole('button', { name: copy.tab, exact: true }).click();
    await expect(page.getByRole('dialog', { name: copy.tab })).toBeVisible();
  } else {
    // By keyboard: the panel's resize handle overlaps the tab row's top edge, so a pointer click lands on it.
    const tab = page.getByRole('tablist', { name: en.code.panel.label }).getByRole('tab', { name: copy.tab });
    await tab.focus();
    await page.keyboard.press('Enter');
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  }
}

const region = (page: Page) => page.getByRole('region', { name: copy.region }).last();

test.describe('code · runs', () => {
  test.skip(!featureEnabled('code'), 'the code feature is disabled in config/features.ts');

  for (const state of STATES) {
    test(`topology · ${state}`, async ({ page, scenario, a11y, cspViolations }, info) => {
      await scenario.gotoPath(url(`listRuns:${state}`));
      await openView(page);
      const view = region(page);
      await expect(view).toHaveAttribute('aria-busy', state === 'loading' ? 'true' : 'false');
      if (state === 'error') await expect(view.getByRole('alert').first()).toContainText(copy.errorTitle);
      if (state === 'empty') await expect(view.getByText(copy.empty.title)).toBeVisible();
      if (state === 'populated') {
        await expect(view.getByRole('region', { name: 'Start group 0' })).toBeVisible();
        await expect(
          view.getByRole('listitem', { name: 'server' }).getByText('Listens at 127.0.0.1:7000'),
        ).toBeVisible();
        await expect(
          view.getByRole('listitem', { name: 'client-b' }).getByText('Cannot reach server: SERVER_ADDR is not set'),
        ).toBeVisible();
      }
      await cspViolations.ignoringScreenshotArtifacts(() =>
        page.screenshot({ path: info.outputPath(`runs-${state}.png`), fullPage: true }),
      );
      if (state !== 'loading') await a11y.expectNoViolations();
    });
  }

  test('live: a role becomes ready and the run passes while the view is open', async ({
    page,
    scenario,
    cspViolations,
  }, info) => {
    await scenario.gotoPath(url('populated'));
    await openView(page);
    const view = region(page);
    const clientB = view.getByRole('listitem', { name: 'client-b' });
    await expect(clientB.getByText(copy.roleState.starting, { exact: true })).toBeVisible();
    await expect(view.getByText(copy.live)).toBeVisible();
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: info.outputPath('runs-live-before.png'), fullPage: true }),
    );
    await expect(clientB.getByText(copy.roleState.ready, { exact: true })).toBeVisible({ timeout: 10_000 });
    // Exact: the run picker's options name each run's state too ("lobby join · Passed").
    await expect(view.getByText(copy.state.passed, { exact: true }).first()).toBeVisible({ timeout: 10_000 });
    await expect(view.getByText(copy.live)).toHaveCount(0);
    await expect(view.getByText('server · server.log')).toBeVisible();
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: info.outputPath('runs-live-after.png'), fullPage: true }),
    );
  });
});
