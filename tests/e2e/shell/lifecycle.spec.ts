/**
 * The service status (capability `lifecycle.statusChecks`): `?serviceStatus=` (dev/e2e builds) stands in for a server
 * that says so. Below the minimum version the "Update required" screen replaces the whole app (its h1 focused, no
 * navigation); maintenance and degraded service show a dismissible banner above the page, the app still usable. Axe
 * and the data-ui check on each. A healthy service shows neither (and the status was asked for).
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { requestLog } from '../chat/support.ts';
import { expect, test } from '../fixtures.ts';
import { en, SAMPLE_HEADING, SAMPLE_PAGE } from './support.ts';

const NONE = undefined;
const status = (value: string) => ({ serviceStatus: value });

test.describe('service status', () => {
  test.skip(!CAPABILITIES.lifecycle.statusChecks, 'lifecycle.statusChecks is off in this build');

  test('update required: the screen instead of the app', async ({ page, scenario, a11y, dataUi }) => {
    await scenario.goto(SAMPLE_PAGE, NONE, status('update-required'));
    const heading = page.getByRole('heading', {
      level: 1,
      name: new RegExp(en.lifecycle.status.updateRequired.title.replace('{appName}', '.+')),
    });
    await expect(heading).toBeVisible();
    await expect(heading).toBeFocused();
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.getByRole('button', { name: en.lifecycle.status.updateRequired.action })).toBeVisible();
    await a11y.expectNoViolations();
    await dataUi.expectAllStamped();
  });

  test('maintenance: a banner above the page, dismissible, the app still works', async ({
    page,
    scenario,
    a11y,
    dataUi,
  }) => {
    await scenario.goto(SAMPLE_PAGE, NONE, status('maintenance'));
    const banner = page.getByRole('region', { name: en.lifecycle.status.maintenance.title });
    await expect(banner).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: SAMPLE_HEADING })).toBeVisible();
    await a11y.expectNoViolations();
    await dataUi.expectAllStamped();
    await banner.getByRole('button', { name: en.ui.banner.dismiss }).click();
    await expect(banner).toHaveCount(0);
    await expect(page.locator('body')).not.toBeFocused();
  });

  test('degraded: a quieter banner', async ({ page, scenario, a11y }) => {
    await scenario.goto(SAMPLE_PAGE, NONE, status('degraded'));
    await expect(page.getByRole('region', { name: en.lifecycle.status.degraded.title })).toBeVisible();
    await a11y.expectNoViolations();
  });

  test('healthy: asked for, and nothing shown', async ({ page, scenario }) => {
    await scenario.goto(SAMPLE_PAGE);
    await expect(page.getByRole('heading', { level: 1, name: SAMPLE_HEADING })).toBeVisible();
    await expect
      .poll(async () => (await requestLog(page)).some((entry) => entry.endpoint === 'getServiceStatus'))
      .toBe(true);
    await expect(page.getByRole('region', { name: en.lifecycle.status.maintenance.title })).toHaveCount(0);
  });
});
