/**
 * The Spending tab (workbench module `spend`, placed `'tab'` in config/workbench.ts) in a real browser on the mock
 * backend at the e2e clock (the mock epoch: the sample calls are the thirty days before it): its own page at
 * /spend with the totals, every chart, the calls and the limits; the drill-down from a project into its sessions;
 * and, on every layout project (a phone, 320 px, 200% text), nothing scrolling sideways, as charts and as tables.
 */
import { WORKBENCH } from '../../../config/workbench.ts';
import { expect, test } from '../fixtures.ts';
import { describeReflow } from '../reflow.ts';
import { en, featureEnabled } from './support.ts';

const SHOWN = featureEnabled('lab') && WORKBENCH.spend === 'tab';
test.skip(!SHOWN, 'Spending is not its own tab in this build (config/workbench.ts)');

describeReflow([
  {
    name: 'spending (charts)',
    target: 'spend',
    ready: (page) => expect(page.getByRole('heading', { name: en.spend.totals.billed })).toBeVisible(),
  },
  {
    name: 'spending (tables)',
    target: 'spend',
    params: { show: 'table' },
    ready: (page) => expect(page.getByRole('heading', { name: en.spend.totals.billed })).toBeVisible(),
  },
]);

test.describe('the Spending tab', () => {
  test('its page: totals, charts, calls and limits; a project opens its sessions', async ({ page, scenario }) => {
    await scenario.goto('spend');
    await expect(page.getByRole('heading', { level: 1, name: en.spend.views.spend })).toBeVisible();
    for (const title of [
      en.spend.totals.billed,
      en.spend.totals.equivalent,
      en.spend.charts.overTime.day,
      en.spend.charts.bySystem,
      en.spend.charts.byProject,
      en.spend.charts.byModel,
      en.spend.charts.byAccount,
      en.spend.calls.title,
      en.spend.limits.title,
    ]) {
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
    }
    const projects = page.locator('[data-ui="tile"]', {
      has: page.getByRole('heading', { name: en.spend.charts.byProject }),
    });
    await projects.getByRole('button', { name: 'Website' }).click();
    await expect(page).toHaveURL(/project=cc-project-web/);
    await expect(
      page.getByRole('heading', { name: en.spend.charts.bySession.replace('{project}', 'Website') }),
    ).toBeVisible();
    await page.goBack();
    await expect(page).not.toHaveURL(/project=/);
  });
});
