/**
 * A machine's access and terminal on the Machines page (2026-11-30). From the app's nav, as the
 * owner gets there, on desktop and on a phone:
 *  - "This machine" (the one the app runs on) says under Access what decides instead of a level, and opens a terminal;
 *  - another machine (an AutoHUB agent) keeps its access select and its terminal.
 * Each control is scrolled to inside the page's scroller and must be wholly on the screen and take the tap.
 */
import type { Locator, Page, TestInfo } from '@playwright/test';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, fill, isCompact } from './support.ts';

async function snap(page: Page, info: TestInfo, name: string): Promise<void> {
  const file = info.outputPath(`${name}.png`);
  await page.screenshot({ path: file });
  await info.attach(name, { path: file, contentType: 'image/png' });
}

/** The control scrolled to, wholly on the screen, and nothing over it takes the tap. */
async function reachable(control: Locator): Promise<void> {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeInViewport({ ratio: 1 });
  await control.click({ trial: true, timeout: 5_000 });
}

/** The Machines page from the nav: the rail on wide screens, the bottom tabs (or their More) on a phone. */
async function openMachines(page: Page): Promise<void> {
  const name = en.shell.routes.fleet;
  const link = page.getByRole('link', { name, exact: true });
  const more = page.getByRole('button', { name: en.shell.navMore.label, exact: true });
  // The Machines tab is the admins' (accounts phase 3d): it joins the rail once the session says who is asking, so
  // wait for it, or for a phone's More, before choosing (owner-approved 2026-12-04).
  await expect(link.first().or(more)).toBeVisible();
  if ((await link.count()) > 0 && (await link.first().isVisible())) {
    await link.first().click();
    return;
  }
  await more.click();
  await page.getByRole('link', { name, exact: true }).last().click();
}

/** Opens `machine`'s details from the list and answers them. */
async function openDetail(page: Page, machine: string): Promise<Locator> {
  const list = page.getByRole('list', { name: en.fleet.list.label });
  await expect(list).toBeVisible();
  await list.getByRole('button', { name: machine, exact: true }).click();
  const detail = page.getByRole('region', { name: machine, exact: true });
  await expect(detail).toBeVisible();
  if (await isCompact(page)) await expect(list).toHaveCount(0);
  return detail;
}

test.describe('a machine’s access and terminal', () => {
  test.skip(!featureEnabled('fleet'), 'the fleet feature is disabled in config/features.ts');

  test('this machine: what decides its access, and its own terminal', async ({ page, scenario }, info) => {
    test.setTimeout(60_000);
    await scenario.goto('chat', { global: 'populated', endpoints: {} });
    await openMachines(page);
    const name = en.fleet.route.badge.host;
    const detail = await openDetail(page, name);
    await snap(page, info, 'this-machine');

    const access = detail.getByRole('region', { name: en.machines.access.title, exact: true });
    await reachable(access);
    // The note after the app's name: what decides instead of a level.
    await expect(access).toContainText(en.machines.access.host.split('{appName}')[1] ?? '');

    const open = detail.getByRole('button', { name: en.machines.terminal.open, exact: true });
    await reachable(open);
    await snap(page, info, 'this-machine-terminal-button');
    await open.click();
    const terminal = detail.getByRole('group', { name: fill(en.machines.terminal.name, { machine: name }) });
    await expect(terminal).toBeVisible();
    await expect(detail.getByRole('button', { name: en.machines.terminal.close, exact: true })).toBeVisible();
    await snap(page, info, 'this-machine-terminal-open');
  });

  test('another machine keeps its access select and its terminal', async ({ page, scenario }, info) => {
    test.setTimeout(60_000);
    await scenario.goto('chat', { global: 'populated', endpoints: {} });
    await openMachines(page);
    const detail = await openDetail(page, 'Office PC');
    await expect(detail.getByRole('heading', { name: en.machines.access.title, exact: true })).toBeVisible();
    await reachable(detail.getByRole('combobox').first());
    await reachable(detail.getByRole('button', { name: en.machines.terminal.open, exact: true }));
    await snap(page, info, 'studio-pc');
  });
});
