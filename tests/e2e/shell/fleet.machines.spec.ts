/**
 * The ONE Machines list (worker tunnel contract § 11.2), walked in the app on every project, light and dark: one list
 * with this machine first and each machine's connection badge; on wide layouts a machine's details beside the list
 * (its address `/fleet/<id>`), on a phone the list alone, one column with no horizontal scroll and 44 px rows, then
 * the details alone with Back; "Add a machine" offering both ways. Each step is checked with axe and photographed
 * (attached to the report).
 */
import type { Page, TestInfo } from '@playwright/test';
import { paths } from '../../../src/app/route-paths.ts';
import { machinePath } from '../../../src/features/fleet/params.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, isCompact, reapplyScheme, SCHEMES } from './support.ts';

const list = (page: Page) => page.getByRole('list', { name: en.fleet.list.label });
const row = (page: Page, name: string) => list(page).getByRole('button', { name, exact: true });
const detail = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

async function snap(page: Page, info: TestInfo, name: string): Promise<void> {
  const file = info.outputPath(`${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  await info.attach(name, { path: file, contentType: 'image/png' });
}

/** Nothing on the page is wider than the window: neither the document nor the page's scroller scrolls sideways. */
async function noHorizontalScroll(page: Page): Promise<void> {
  const scroller = page.getByRole('region', { name: en.shell.routes.fleet, exact: true });
  const inner = await scroller.evaluate((element) => element.scrollWidth - element.clientWidth);
  const outer = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(Math.max(inner, outer)).toBeLessThanOrEqual(1);
}

test.describe('the Machines list', () => {
  test.skip(!featureEnabled('fleet'), 'the fleet feature is disabled in config/features.ts');

  for (const scheme of SCHEMES) {
    test.describe(`${scheme} scheme`, () => {
      test.use({ colorScheme: scheme });

      test(`one list, a machine's details, the Add menu (${scheme})`, async ({ page, scenario, a11y }, info) => {
        test.setTimeout(60_000);
        await scenario.goto('fleet', { global: 'populated', endpoints: {} });
        await reapplyScheme(page, scheme);
        await expect(list(page)).toBeVisible();
        await expect(row(page, 'This machine')).toBeVisible();
        const vegaRow = list(page)
          .locator(':scope > li')
          .filter({ has: page.getByRole('button', { name: 'vega', exact: true }) });
        await expect(vegaRow.getByText(en.fleet.route.badge.hub, { exact: true })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Paired machines' })).toHaveCount(0);
        const compact = await isCompact(page);
        if (compact) {
          await expect(detail(page, 'This machine')).toHaveCount(0);
          await noHorizontalScroll(page);
          for (const button of await list(page).getByRole('button').all()) {
            expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
          }
        } else {
          await expect(detail(page, 'This machine')).toBeVisible();
        }
        await a11y.expectNoViolations();
        await snap(page, info, `machines-list-${scheme}`);

        await row(page, 'vega').click();
        await expect(page).toHaveURL(new RegExp(`${machinePath('vega')}$`));
        await expect(detail(page, 'vega')).toBeVisible();
        await expect(detail(page, 'vega').getByText(en.fleet.route.detail.hub)).toBeVisible();
        if (compact) {
          await expect(list(page)).toHaveCount(0);
          await noHorizontalScroll(page);
        } else {
          await expect(list(page)).toBeVisible();
        }
        await a11y.expectNoViolations();
        await snap(page, info, `machines-vega-${scheme}`);

        if (compact) {
          await page.getByRole('button', { name: en.fleet.list.back }).click();
          await expect(page).toHaveURL(new RegExp(`${paths.route('fleet')}$`));
          await expect(list(page)).toBeVisible();
        }

        await page.getByRole('button', { name: en.machines.add.button }).click();
        await expect(page.getByRole('menuitem', { name: en.machines.add.code })).toBeVisible();
        await expect(page.getByRole('menuitem', { name: en.machines.add.ssh })).toBeVisible();
        await snap(page, info, `machines-add-menu-${scheme}`);
        await page.getByRole('menuitem', { name: en.machines.add.ssh }).click();
        await expect(page.getByRole('dialog', { name: en.machines.ssh.add.title })).toBeVisible();
        await a11y.expectNoViolations();
        await snap(page, info, `machines-add-ssh-${scheme}`);
      });
    });
  }
});
