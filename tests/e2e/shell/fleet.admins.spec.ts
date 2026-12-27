/**
 * The Machines tab is this app's admins' (accounts phase 3d; 2026-12-04, decision 4), on the mock, on desktop
 * and on a phone. The mock acts as one person, its install's admin; it has no signed-in person who is not an admin,
 * so "not an admin" here is the session that answers no person (`?mock=getSession:empty`), which the app treats the
 * same: the nav (the rail, or the phone's bottom tabs and their More sheet) has no Machines, and its address answers
 * the not-found page. The negative control: the admin's nav lists it and its address is the Machines page.
 */
import type { Page } from '@playwright/test';
import { endpoint } from '../../harness/scenario.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, isCompact, SAMPLE_PAGE } from './support.ts';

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

test.describe('the Machines tab is for admins', () => {
  test.skip(!featureEnabled('fleet'), 'the fleet feature is disabled in config/features.ts');

  test('no person: its address is not found, and the nav has no Machines', async ({ page, scenario, a11y }) => {
    await scenario.goto('fleet', endpoint('getSession', 'empty'));
    // The not-found page waits for the answer to who is asking: the nav below is the answered one.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(en.shell.notFound.title);
    await expect(page.getByRole('region', { name: en.fleet.regionLabel })).toHaveCount(0);
    expect(await machinesLinks(page)).toBe(0);
    await a11y.expectNoViolations();
  });

  test('negative control: the admin (the mock’s person) has Machines, and its page', async ({ page, scenario }) => {
    await scenario.goto(SAMPLE_PAGE);
    await expect.poll(() => machinesLinks(page)).toBe(1);
    await scenario.goto('fleet');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(en.shell.routes.fleet);
  });
});
