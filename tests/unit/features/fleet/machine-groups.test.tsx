/**
 * The Machines list grouped by AutoHUB deployment, then business (accounts phase 5, 2026-12-06), and a business
 * organisation's view (src/features/fleet/list/groups.ts, MachineList, FleetPage): this app's own machines first under
 * "This {appName}", then each deployment by name under its heading (with its count of machines), its businesses by
 * name under theirs and "No business" last; a machine (device) goes whole where its first agent connection does; with
 * no agent there is no heading at all. An admin acting in a business's organisation sees only that deployment's
 * machines, and a line says so.
 */
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MachineEntry, MachinesData } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { paths } from '../../../../src/app/route-paths.ts';
import { t } from '../../../../src/copy/index.ts';
import { grouped, inDeployment, placeOf, type HubPlace } from '../../../../src/features/fleet/list/groups.ts';
import { mergeMachines } from '../../../../src/features/fleet/list/merge.ts';
import { MACHINE_PARAM } from '../../../../src/features/fleet/params.ts';
import { Component as FleetRoute } from '../../../../src/features/fleet/route.tsx';
import { generateMachinesWithDevices, STUDIO_AGENT, VEGA } from '../../../../src/mocks/machines.mock.ts';
import { BUSINESS_ORGANIZATION, MOCK_HUBS, PERSONAL_ORGANIZATION } from '../../../../src/mocks/organizations.mock.ts';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

const place = (linkId: string, hubName: string | null, businessName: string | null): HubPlace => ({
  linkId,
  hubName,
  businessName,
});

describe('the groups (pure)', () => {
  it('are none without an AutoHUB agent', () => {
    expect(
      grouped([
        { item: 'a', place: null },
        { item: 'b', place: null },
      ]),
    ).toBeNull();
  });

  it('put this app’s own first, deployments by name then link, businesses by name and none last, keeping order', () => {
    const casa = (business: string | null) => place('link-casa', 'Home Lab', business);
    const harbor = place('link-harbor', 'Harbor Works Hub', null);
    const groups = grouped([
      { item: 'casa-none', place: casa(null) },
      { item: 'own-1', place: null },
      { item: 'casa-ops', place: casa('Ops') },
      { item: 'harbor', place: harbor },
      { item: 'casa-annex', place: casa('Annex') },
      { item: 'own-2', place: null },
      { item: 'casa-ops-2', place: casa('Ops') },
    ]);
    expect(groups?.map(({ item, deployment, business }) => [item, deployment, business])).toEqual([
      ['own-1', true, false],
      ['own-2', false, false],
      // Harbor names no business: no business heading there.
      ['harbor', true, false],
      ['casa-annex', true, true],
      ['casa-ops', false, true],
      ['casa-ops-2', false, false],
      ['casa-none', false, true],
    ]);
  });

  it('keep two deployments of one name apart', () => {
    const groups = grouped([
      { item: 'one', place: place('link-1', 'Home Lab', null) },
      { item: 'two', place: place('link-2', 'Home Lab', null) },
    ]);
    expect(groups?.map(({ deployment }) => deployment)).toEqual([true, true]);
  });
});

const populated = (): MachinesData => generateMachinesWithDevices();

describe('a business organisation’s view (pure)', () => {
  it('keeps that deployment’s agents only, with the machines holding them and what those run on', () => {
    const data = populated();
    const rows = mergeMachines(data, undefined);
    const casa = inDeployment(MOCK_HUBS.first.linkId, rows, data.devices ?? []);
    expect(casa.rows.map((row) => row.name).sort()).toEqual([STUDIO_AGENT.name, 'lobby-kiosk', VEGA.name].sort());
    expect(casa.rows.every((row) => placeOf(row)?.linkId === MOCK_HUBS.first.linkId)).toBe(true);
    // The VM and the Proxmox node it runs on; the Windows desktop; the kiosk. Not the build box beside that VM.
    expect(casa.devices.map((device) => device.id).sort()).toEqual([
      'device-lobby-kiosk',
      'device-metal01',
      'device-studio-pc',
      'device-vega',
    ]);
    const harbor = inDeployment(MOCK_HUBS.second.linkId, rows, data.devices ?? []);
    expect(harbor.rows.map((row) => row.name)).toEqual(['small-pi']);
  });
});

// ── the page ────────────────────────────────────────────────────────────────────────────────────────────────────────

async function renderPage(actingIn = PERSONAL_ORGANIZATION, machines?: MachinesData) {
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  vi.spyOn(handle.client, 'listMyOrganizations').mockResolvedValue({
    organizations: [PERSONAL_ORGANIZATION, BUSINESS_ORGANIZATION],
    currentId: actingIn.id,
  });
  if (machines !== undefined) vi.spyOn(handle.client, 'listMachines').mockResolvedValue(machines);
  renderRoutes([{ path: `${paths.route('fleet')}/:${MACHINE_PARAM}?`, element: <FleetRoute /> }], {
    services: createTestServices({ api: handle.client, apiHandle: handle }),
    layout: createFakeLayoutController('expanded'),
    initialEntries: [paths.route('fleet')],
  });
  // The admin's page (the shell's PageGate waits for who is asking; here, its intro says it is in).
  await screen.findByText(t('fleet.intro'));
  return screen.findByRole('list', { name: t('fleet.list.label') });
}

const topItems = (list: HTMLElement): HTMLElement[] =>
  within(list)
    .getAllByRole('listitem')
    .filter((item) => item.parentElement === list);

/** The list's headings, in order, as "level text". */
const headingsOf = (list: HTMLElement): string[] =>
  within(list)
    .getAllByRole('heading')
    .filter((heading) => heading.tagName === 'H2' || heading.tagName === 'H3')
    .filter((heading) => !heading.closest('[data-ui="item-card"]'))
    .map((heading) => `${heading.tagName} ${heading.textContent}`);

describe('the Machines list', () => {
  it('groups by deployment, then business, this app’s own first; a machine stays whole', async () => {
    const list = await renderPage();
    const hub = (name: string) => t('fleet.groups.hub', { name });
    expect(headingsOf(list)).toEqual([
      `H2 ${t('fleet.groups.thisApp')}`,
      `H2 ${hub(MOCK_HUBS.second.hubName)}`,
      'H3 Harbor Works Yard',
      `H2 ${hub(MOCK_HUBS.first.hubName)}`,
      'H3 Home Lab Ops',
      `H3 ${t('fleet.groups.noBusiness')}`,
    ]);
    // Still one list of the same machines: eight items, as ungrouped.
    expect(topItems(list)).toHaveLength(8);
    // Harbor Works Hub counts its one machine; small-pi's title sits under its business (h4).
    const harbor = within(list).getByRole('heading', {
      level: 2,
      name: new RegExp(`^${MOCK_HUBS.second.hubName}`, 'u'),
    });
    expect(harbor.closest('li')).toHaveTextContent(t('fleet.groups.count.one'));
    expect(within(list).getByRole('heading', { level: 4, name: 'small-pi' })).toBeInTheDocument();
    // This app's own machines' titles sit under their group's heading (h3).
    expect(within(list).getByRole('heading', { level: 3, name: 'workstation' })).toBeInTheDocument();
    // vega's Proxmox node, with the build box beside vega, stands whole under Home Lab's "No business".
    const order = topItems(list).map((item) => item.textContent);
    const noBusiness = order.findIndex((text) => text.includes(t('fleet.groups.noBusiness')));
    expect(order[noBusiness]).toContain('metal01');
    expect(order[noBusiness]).toContain('build-box');
  });

  it('has no heading without an AutoHUB agent', async () => {
    const data = populated();
    const own = data.machines.map(({ hub: _hub, ...machine }): MachineEntry => machine);
    const list = await renderPage(PERSONAL_ORGANIZATION, { ...data, machines: own });
    expect(headingsOf(list)).toEqual([]);
    expect(within(list).getByRole('heading', { level: 2, name: 'workstation' })).toBeInTheDocument();
  });

  it('in a business’s organisation, an admin sees that deployment’s machines only, and is told so', async () => {
    const list = await renderPage(BUSINESS_ORGANIZATION);
    expect(
      screen.getByText(
        t('fleet.groups.view', { organization: BUSINESS_ORGANIZATION.name, hub: MOCK_HUBS.first.hubName }),
      ),
    ).toBeInTheDocument();
    for (const name of [VEGA.name, STUDIO_AGENT.name, 'lobby-kiosk']) {
      expect(within(list).getByRole('button', { name })).toBeInTheDocument();
    }
    for (const name of ['small-pi', 'workstation', 'build-box', 'This machine']) {
      expect(within(list).queryByRole('button', { name })).toBeNull();
    }
    expect(headingsOf(list)[0]).toMatch(new RegExp(`^H2 ${MOCK_HUBS.first.hubName}`, 'u'));
  });
});
