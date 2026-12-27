/**
 * Workbench placements end to end, on the agents feature's Memory module: the same module as a section of the Lab, a
 * view of the Agents page, its own tab, a settings section and switched off — each pinned for one page load with the
 * dev/e2e build's `?workbench=memory:<placement>` (src/app/workbench/override.ts), each reached through its own
 * address `/memory` (which redirects to wherever the module lives), each with axe. Settings keeps every user's simple
 * "What the AI remembers about you" section in all of them. Named `agents.*.spec.ts`, so `pnpm feature:remove
 * agents` takes it.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { WORKBENCH } from '../../../config/workbench.ts';
import { ROUTE_SEGMENTS, SETTINGS_PARAM } from '../../../src/app/route-paths.ts';
import { WORKBENCH_OVERRIDE_PARAM } from '../../../src/app/workbench/override.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, SAMPLE_PAGE, settingsDialog } from './support.ts';

test.skip(!featureEnabled('agents') || !CAPABILITIES.agents.memory, 'the agents feature or its memory is off');

/** `?workbench=memory:<placement>` for this page load. */
const pin = (placement: string): Readonly<Record<string, string>> => ({
  [WORKBENCH_OVERRIDE_PARAM]: `memory:${placement}`,
});
/** A host page's path segment (the Lab may be a removed feature: then its tests skip). */
const segment = (id: string): string => (ROUTE_SEGMENTS as Partial<Record<string, string>>)[id] ?? id;
/** Settings links to the Memory module while it ships somewhere other than Settings itself. */
const LINKED = WORKBENCH.memory !== 'off' && WORKBENCH.memory !== 'settings';
/** The Memory module's list: the shared notes list as `mine` (src/app/memory, its StateView region). */
const MEMORY_REGION = { name: en.memory.notes.region.all, exact: true } as const;

test.describe('the Memory module, placed', () => {
  test('in the Lab: a section under its group, titled under the Lab', async ({ page, scenario, a11y }) => {
    test.skip(!featureEnabled('lab'), 'the Lab does not ship: a lab placement shows on the owner’s page');
    await scenario.goto('memory', null, pin('lab'));
    await expect(page).toHaveURL(new RegExp(`/${segment('lab')}/memory(?:\\?|$)`));
    await expect(page.getByRole('heading', { level: 2, name: en.agents.views.memory })).toBeVisible();
    const region = page.getByRole('region', MEMORY_REGION);
    await expect(region).toHaveAttribute('aria-busy', 'false');
    await expect(region.getByRole('listitem').first()).toBeVisible();
    await a11y.expectNoViolations();
  });

  test('on its owner’s page: one of the Agents page’s views', async ({ page, scenario, a11y }) => {
    await scenario.goto('memory', null, pin('owner'));
    await expect(page).toHaveURL(new RegExp(`/${segment('agents')}\\?(?:.*&)?view=memory`));
    await expect(page.getByRole('tab', { name: en.agents.views.memory })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('region', MEMORY_REGION).getByRole('listitem').first()).toBeVisible();
    await a11y.expectNoViolations();
  });

  test('as its own tab: a nav destination and a page titled by the module', async ({ page, scenario, a11y }) => {
    await scenario.goto('memory', null, pin('tab'));
    await expect(page).toHaveURL(new RegExp(`/memory(?:\\?|$)`));
    await expect(page.getByRole('heading', { level: 1, name: en.agents.views.memory })).toBeVisible();
    await expect(page.getByRole('region', MEMORY_REGION).getByRole('listitem').first()).toBeVisible();
    const nav = page.getByRole('navigation', { name: en.shell.primaryNav });
    const link = nav.getByRole('link', { name: en.agents.views.memory });
    const more = nav.getByRole('button', { name: en.shell.navMore.label });
    await expect(link.or(more).first()).toBeVisible();
    await a11y.expectNoViolations();
  });

  test('in Settings: a section of the settings dialog', async ({ page, scenario, a11y }) => {
    await scenario.goto('memory', null, pin('settings'));
    const dialog = settingsDialog(page);
    await expect(dialog).toBeVisible();
    expect(new URL(page.url()).searchParams.get(SETTINGS_PARAM)).toBe('workbench-memory');
    await expect(dialog.getByRole('region', MEMORY_REGION).getByRole('listitem').first()).toBeVisible();
    await a11y.expectNoViolations();
  });

  test('off: nowhere — no view, no link — while Settings keeps what the AI remembers', async ({
    page,
    scenario,
    a11y,
  }) => {
    await scenario.goto('agents', null, { ...pin('off'), view: 'memory' });
    await expect(page.getByRole('heading', { level: 1, name: en.shell.routes.agents })).toBeVisible();
    await expect(page.getByRole('tab', { name: en.agents.views.memory })).toHaveCount(0);
    await expect(page.getByRole('link', { name: new RegExp(en.agents.views.memory) })).toHaveCount(0);
    await expect(page.getByRole('region', MEMORY_REGION)).toHaveCount(0);

    await scenario.goto(SAMPLE_PAGE, null, { ...pin('off'), [SETTINGS_PARAM]: 'agents-memory' });
    const dialog = settingsDialog(page);
    // Settings keeps the switch and how much is remembered; with the module off there is nowhere to link to.
    await expect(dialog.getByRole('switch', { name: en.agents.personalization.memory.label })).toBeVisible();
    await expect(dialog.getByText(/waiting for review/)).toBeVisible();
    await expect(dialog.getByRole('link', { name: en.settings.memory.manage })).toHaveCount(0);
    await a11y.expectNoViolations();
  });
});

test.describe('Settings › Projects & data › Memory', () => {
  test('every user can turn memory off there, and sees how much is remembered', async ({ page, scenario }) => {
    await scenario.goto(SAMPLE_PAGE, null, { [SETTINGS_PARAM]: 'agents-memory' });
    const dialog = settingsDialog(page);
    // The notes are the Memory module's (it lists, edits and forgets them): Settings says how many and links there.
    await expect(dialog.getByText(/waiting for review/)).toBeVisible();
    await expect(dialog.getByRole('list', { name: en.memory.notes.list.notes })).toHaveCount(0);
    if (LINKED) await expect(dialog.getByRole('link', { name: en.settings.memory.manage })).toBeVisible();

    const memory = dialog.getByRole('switch', { name: en.agents.personalization.memory.label });
    await expect(memory).toBeChecked();
    await memory.click();
    await expect(memory).not.toBeChecked();
  });
});
