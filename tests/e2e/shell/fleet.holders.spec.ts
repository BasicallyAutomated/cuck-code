/**
 * The Machines tab of someone who is not an admin but has a machine assigned to them (accounts phase 5,
 * 2026-12-06), on the
 * mock, on desktop and on a phone. `?mock=getSession:member` acts as the mock's member, Alan, who holds small-pi
 * (src/mocks/machines.mock.ts › MACHINE_HOLDERS): the nav (the rail, or the bottom tabs and their More sheet) lists
 * Machines once, the page lists that one machine with the quiet line on who decides, and nothing of an admin's shows (Add
 * a machine, the fleet board's sections, a machine's Access, opt-in, kill switch or revoke). The same member with no
 * machine (`listMachines:empty`) has no Machines, and its address answers the not-found page.
 */
import type { Page } from '@playwright/test';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { SMALL_PI } from '../../../src/mocks/machines.mock.ts';
import { endpoint } from '../../harness/scenario.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, isCompact, SAMPLE_PAGE } from './support.ts';

const MEMBER = endpoint('getSession', 'member');
const MEMBER_WITHOUT_MACHINES = { endpoints: { ...MEMBER.endpoints, ...endpoint('listMachines', 'empty').endpoints } };

/** Every Machines link the nav offers: the rail or bottom tabs, and on a phone the More sheet too. */
async function machinesLinks(page: Page): Promise<number> {
  const nav = page.getByRole('navigation', { name: en.shell.primaryNav });
  await expect(nav).toBeVisible();
  const name = en.shell.routes.fleet;
  const more = nav.getByRole('button', { name: en.shell.navMore.label, exact: true });
  if ((await isCompact(page)) && (await more.count()) > 0) {
    await more.click();
    const sheet = page.getByRole('dialog', { name: en.shell.navMore.title });
    await expect(sheet).toBeVisible();
    const count =
      (await nav.getByRole('link', { name, exact: true }).count()) +
      (await sheet.getByRole('link', { name, exact: true }).count());
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    return count;
  }
  return nav.getByRole('link', { name, exact: true }).count();
}

test.describe('the Machines tab of someone with a machine assigned to them', () => {
  test.skip(!featureEnabled('fleet'), 'the fleet feature is disabled in config/features.ts');
  test.skip(!(CAPABILITIES.code.enabled && CAPABILITIES.code.localMode), 'code.localMode is off in this build');

  test('lists Machines, and the page holds only their machine and nothing an admin decides', async ({
    page,
    scenario,
    a11y,
  }) => {
    await scenario.goto(SAMPLE_PAGE, MEMBER);
    await expect.poll(() => machinesLinks(page)).toBe(1);

    await scenario.goto('fleet', MEMBER);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(en.shell.routes.fleet);
    await expect(page.getByText(en.fleet.holder.intro)).toBeVisible();
    const list = page.getByRole('list', { name: en.fleet.list.label });
    await expect(list.getByRole('button', { name: SMALL_PI.name, exact: true })).toBeVisible();
    await expect(list.locator(':scope > li')).toHaveCount(1);
    // Nothing of an admin's: no Add a machine, no board (its queue, Needs a look, the policy, Merge checks).
    await expect(page.getByRole('button', { name: en.machines.add.button })).toHaveCount(0);
    await expect(page.getByText(en.fleet.intro)).toHaveCount(0);

    // Its details (beside the list, or alone on a phone once opened): no Access, opt-in, kill switch nor revoke.
    if (await isCompact(page)) await list.getByRole('button', { name: SMALL_PI.name, exact: true }).click();
    const detail = page.getByRole('region', { name: SMALL_PI.name, exact: true });
    await expect(detail.getByRole('heading', { name: SMALL_PI.name })).toBeVisible();
    await expect(detail.getByRole('heading', { name: en.machines.leases.title })).toBeVisible();
    await expect(detail.getByRole('heading', { name: en.machines.access.title })).toHaveCount(0);
    await expect(detail.getByRole('switch', { name: en.machines.optIn.label })).toHaveCount(0);
    await expect(detail.getByRole('button', { name: en.machines.kill.button })).toHaveCount(0);
    await expect(detail.getByRole('button', { name: en.machines.revoke.button })).toHaveCount(0);
    await a11y.expectNoViolations();
  });

  test('with no machine assigned: no Machines, and its address is not found', async ({ page, scenario }) => {
    await scenario.goto('fleet', MEMBER_WITHOUT_MACHINES);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(en.shell.notFound.title);
    await expect(page.getByRole('region', { name: en.fleet.regionLabel })).toHaveCount(0);
    expect(await machinesLinks(page)).toBe(0);
  });
});
