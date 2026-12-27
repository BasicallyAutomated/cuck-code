/**
 * The browser walk of A5.7, A5.8 and A5.13 at 1440×900 (desktop only, D10): the Code tab's Forks tab (who is here —
 * only you: presence and handoffs went with the old hosted build in L.11 — a fork from a step, a replay from the
 * recording) and its Starters tab (the hub's starters, a kind nothing starts from yet said so, a project
 * started from one), then each view's error state. The server rules behind them are proven through the HTTP worker in
 * server/features/{presence,starters,forks}/*.test.ts; this walk proves the tabs are reachable and work in a browser.
 */
import type { Page } from '@playwright/test';
import { paths } from '../../../src/app/route-paths.ts';
import { CODE_PROJECT_PARAM } from '../../../src/features/code/params.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, fill } from './support.ts';

const forks = en.code.forks;
const together = en.code.together;
const starters = en.code.starters;
const url = (mock: string): string =>
  `${paths.route('code')}?${new URLSearchParams({ [CODE_PROJECT_PARAM]: SAMPLE_PROJECT_ID, mock }).toString()}`;

async function openTab(page: Page, label: string): Promise<void> {
  await expect(page.locator('h1')).toHaveText('tiny-math', { timeout: 15_000 });
  const tab = page.getByRole('tablist', { name: en.code.sidebar.label }).getByRole('tab', { name: label });
  await tab.focus();
  await page.keyboard.press('Enter');
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

test.use({ viewport: { width: 1440, height: 900 } });

test.describe('code · working together, forks and starters', () => {
  test.skip(!featureEnabled('code'), 'the code feature is disabled in config/features.ts');

  test('the Forks tab: only you are here, a fork and a replay', async ({ page, scenario, cspViolations }, info) => {
    await scenario.gotoPath(url('populated'));
    await openTab(page, forks.label);
    // The app is one person (L.11): nobody else is here, said once, and no offer or handoff is shown.
    await expect(page.getByText(together.onlyYou)).toHaveCount(1);
    await expect(page.getByRole('group', { name: fill(together.incoming, { name: 'Sam Rivera' }) })).toHaveCount(0);
    await expect(page.getByText(together.handoffTitle)).toHaveCount(0);
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: info.outputPath('forks-populated.png'), fullPage: true }),
    );

    await expect(page.getByText(fill(forks.step, { index: 2, tool: 'edit_file' })).first()).toBeVisible();
    await page
      .getByRole('button', { name: fill(forks.forkLabel, { index: 2, turn: fill(forks.turn, { number: 1 }) }) })
      .click();
    await expect(page.getByText(fill(forks.forked, { title: 'Fix the parser (fork)' }))).toBeVisible();
    await page.getByRole('button', { name: forks.replayStart }).click();
    await expect(
      page.getByRole('status').filter({ hasText: fill(forks.result, { exact: 3, sameTool: 0, unmatched: 0 }) }),
    ).toBeVisible();
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: info.outputPath('forks-after.png'), fullPage: true }),
    );
  });

  test('the Starters tab: the hub’s starters, a kind with no consumer said so, a project started', async ({
    page,
    scenario,
    cspViolations,
  }, info) => {
    await scenario.gotoPath(url('populated'));
    await openTab(page, starters.label);
    await expect(page.getByText('Web app', { exact: true })).toBeVisible();
    await expect(page.getByText('Game server', { exact: true })).toBeVisible();
    await expect(page.getByText(starters.notYet)).toBeVisible();
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: info.outputPath('starters-populated.png'), fullPage: true }),
    );
    await page.getByRole('button', { name: fill(starters.useLabel, { title: 'Web app' }) }).click();
    await expect(page.getByText(fill(starters.started, { name: 'Web app', count: 6 }))).toBeVisible();
  });

  for (const [label, mock, title] of [
    [forks.label, 'getCodeSessionLineage:error', forks.errorTitle],
    [starters.label, 'listCodeStarters:error', starters.errorTitle],
  ] as const) {
    test(`error · ${mock}`, async ({ page, scenario, cspViolations }, info) => {
      await scenario.gotoPath(url(mock));
      await openTab(page, label);
      await expect(page.getByText(title).first()).toBeVisible();
      await cspViolations.ignoringScreenshotArtifacts(() =>
        page.screenshot({ path: info.outputPath(`${mock.replace(':', '-')}.png`), fullPage: true }),
      );
    });
  }
});
