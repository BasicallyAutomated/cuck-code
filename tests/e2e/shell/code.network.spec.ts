/**
 * The Code tab's Network view (A4b.3): on a desktop (the side bar's tab) and on a phone (a sheet from the section
 * above the agent), in its four states, with axe; then a change on the populated project: a host that is not a host
 * name keeps Save off, a valid one saves. The proxy itself (allow and block lists, private ranges, the log, the
 * canary hook, a live install) is proven against real sandboxes by scripts/verify/egress.ts.
 */
import type { Page } from '@playwright/test';
import { paths } from '../../../src/app/route-paths.ts';
import { CODE_PROJECT_PARAM } from '../../../src/features/code/params.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import { PAGE_ASSET_HOSTS } from '../../../src/api/contract/index.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, isCompact, STATES } from './support.ts';

const copy = en.code.network;
const url = (mock: string): string =>
  `${paths.route('code')}?${new URLSearchParams({ [CODE_PROJECT_PARAM]: SAMPLE_PROJECT_ID, mock }).toString()}`;

/** Opens the view: the side bar's tab on a wide layout, the sheet on a phone. */
async function openView(page: Page): Promise<void> {
  await expect(page.locator('h1')).toHaveText('tiny-math', { timeout: 15_000 });
  if (await isCompact(page)) {
    await page.getByRole('button', { name: copy.label, exact: true }).click();
    await expect(page.getByRole('dialog', { name: copy.label })).toBeVisible();
  } else {
    const tab = page.getByRole('tablist', { name: en.code.sidebar.label }).getByRole('tab', { name: copy.label });
    await tab.focus();
    await page.keyboard.press('Enter');
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  }
}

const region = (page: Page) => page.getByRole('region', { name: copy.region }).last();

test.describe('code · network', () => {
  test.skip(!featureEnabled('code'), 'the code feature is disabled in config/features.ts');

  for (const state of STATES) {
    test(`view · ${state}`, async ({ page, scenario, a11y, cspViolations }, info) => {
      await scenario.gotoPath(url(`listCodeProjectEgress:${state}`));
      await openView(page);
      const view = region(page);
      await expect(view).toHaveAttribute('aria-busy', state === 'loading' ? 'true' : 'false');
      if (state === 'error') await expect(view.getByRole('alert').first()).toContainText(copy.unavailable);
      if (state === 'empty') await expect(view.getByText(copy.emptyOff)).toBeVisible();
      if (state === 'populated') {
        await expect(view.getByRole('radio', { name: new RegExp(`^${copy.modes.registries.label}`) })).toBeChecked();
        await expect(view.getByText('registry.npmjs.org:443').first()).toBeVisible();
        await expect(view.getByText(copy.reason.not_allowed)).toBeVisible();
        await expect(view.getByText(copy.reason.private_address)).toBeVisible();
        await expect(view.getByText(copy.reason.get_only)).toBeVisible();
        // The page-asset hosts, listed with their switch (on by default).
        await expect(view.getByRole('switch', { name: copy.assetsSwitch })).toBeChecked();
        for (const host of PAGE_ASSET_HOSTS) await expect(view.getByText(host, { exact: true })).toBeVisible();
      }
      await cspViolations.ignoringScreenshotArtifacts(() =>
        page.screenshot({ path: info.outputPath(`network-${state}.png`), fullPage: true }),
      );
      if (state !== 'loading') await a11y.expectNoViolations();
    });
  }

  test('a change: an address keeps Save off, a host name saves', async ({ page, scenario, cspViolations }, info) => {
    await scenario.gotoPath(url('populated'));
    await openView(page);
    const view = region(page);
    const save = view.getByRole('button', { name: copy.save, exact: true });
    await expect(save).toBeDisabled();
    await view.getByRole('radio', { name: new RegExp(`^${copy.modes.custom.label}`) }).check();
    await expect(save).toBeEnabled();
    const allow = view.getByRole('textbox', { name: copy.allow });
    await allow.fill('10.0.0.1');
    await allow.press('Enter');
    await expect(page.getByText(copy.invalidHost).first()).toBeAttached();
    await expect(save).toBeDisabled();
    await view.getByRole('button', { name: copy.reset }).click();
    await view.getByRole('radio', { name: new RegExp(`^${copy.modes.custom.label}`) }).check();
    await allow.fill('pypi.example.org');
    await allow.press('Enter');
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: info.outputPath('network-change.png'), fullPage: true }),
    );
    await save.click();
    await expect(page.getByText(copy.saved)).toBeVisible();
  });

  test('the page-asset hosts: a manager switches them off and saves', async ({
    page,
    scenario,
    cspViolations,
  }, info) => {
    await scenario.gotoPath(url('populated'));
    await openView(page);
    const view = region(page);
    const save = view.getByRole('button', { name: copy.save, exact: true });
    const assets = view.getByRole('switch', { name: copy.assetsSwitch });
    await expect(assets).toBeChecked();
    await view.getByText(PAGE_ASSET_HOSTS.at(-1) ?? '', { exact: true }).scrollIntoViewIfNeeded();
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: info.outputPath('network-assets-on.png') }),
    );
    await assets.click();
    await expect(assets).not.toBeChecked();
    await expect(save).toBeEnabled();
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: info.outputPath('network-assets-off.png') }),
    );
    await save.click();
    await expect(page.getByText(copy.saved)).toBeVisible();
  });
});
