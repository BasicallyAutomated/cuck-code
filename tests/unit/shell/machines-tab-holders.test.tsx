/**
 * The Machines tab of someone who is not an admin but has machines assigned to them (accounts phase 5,
 * 2026-12-06: they; people with none still have no
 * tab). `hasMachines` is GET /v1/machines, asked only of a signed-in person who is not an admin (the machine the app
 * runs on is everyone's and nobody's assignment, so it does not count); the page waits for it rather than flash "not
 * found". Their page lists only their machines and never asks for the fleet board, its policy or Merge checks (the
 * engine refuses those to them), and offers nothing an admin decides: no Add a machine, no Access, no opt-in, kill
 * switch nor revoke, whatever `canManage` says; a quiet line says who decides.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type { RouteObject } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MachineEntry, MachinesData, MyOrganizationList, Session } from '../../../src/api/contract/index.ts';
import { shownTo } from '../../../src/app/features/derive.ts';
import { APP_FEATURES } from '../../../src/app/features/registry.ts';
import { paths, ROUTE_SEGMENTS } from '../../../src/app/routes.ts';
import { accountAccessOf, NO_ACCOUNT_ACCESS } from '../../../src/app/shell/account/account-access.ts';
import { adminsOrMachineHolders, holdsMachines } from '../../../src/app/shell/account/admins-only.ts';
import { AppShell } from '../../../src/app/shell/AppShell.tsx';
import { ShellHeader } from '../../../src/app/shell/index.ts';
import type { PageRouteHandle } from '../../../src/app/shell/route-handle.ts';
import { t, type CopyText } from '../../../src/copy/index.ts';
import { MACHINE_PARAM } from '../../../src/features/fleet/params.ts';
import { Component as FleetRoute } from '../../../src/features/fleet/route.tsx';
import { SMALL_PI, WORKSTATION } from '../../../src/mocks/machines.mock.ts';
import { fakeApi, ME, never, sessionOf } from '../accounts/harness.tsx';
import { createFakeLayoutController, createTestServices, renderRoutes } from './harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);

afterEach(cleanup);

const MINE: MyOrganizationList = {
  organizations: [{ id: 'org-personal', name: ME.displayName, personal: true, roleId: 'owner' }],
  currentId: 'org-personal',
};

/** The machine the app runs on, as GET /v1/machines lists it to everyone (an AutoHUB agent of the host). */
const HOST: MachineEntry = { ...WORKSTATION, id: 'machine-host', name: 'host-agent', isHubHost: true };
/** The one machine assigned to them; its `canManage` says they paired it themselves (no admin's control still). */
const ASSIGNED: MachineEntry = SMALL_PI;
const listOf = (...machines: MachineEntry[]): MachinesData => ({
  machines,
  hidden: 6,
  generatedAt: '2026-12-06T10:00:00.000Z',
  devices: [],
});

describe('the rule', () => {
  it('offers the tab to an admin, and to anyone else only with a machine assigned to them', () => {
    const member = accountAccessOf(sessionOf(false).user, MINE);
    const holder = accountAccessOf(sessionOf(false).user, MINE, true);
    const admin = accountAccessOf(sessionOf(true).user, MINE, true);
    expect(holder.hasMachines).toBe(true);
    // An admin is offered every machine: nothing is asked of them, nothing said.
    expect(admin.hasMachines).toBeUndefined();
    expect(member.hasMachines).toBeUndefined();
    expect([admin, holder, member, NO_ACCOUNT_ACCESS].map(adminsOrMachineHolders)).toEqual([true, true, false, false]);
    const ids = (access: typeof member) => shownTo(APP_FEATURES.nav, access).map((entry) => entry.id);
    expect(ids(holder)).toContain('fleet');
    expect(ids(member)).not.toContain('fleet');
    // The holder's nav is the admin's: Machines included.
    expect(ids(holder)).toEqual(ids(admin));
  });

  it('counts a machine besides the one the app runs on', () => {
    expect(holdsMachines(listOf(ASSIGNED))).toBe(true);
    expect(holdsMachines(listOf(HOST, ASSIGNED))).toBe(true);
    expect(holdsMachines(listOf(HOST))).toBe(false);
    expect(holdsMachines(listOf())).toBe(false);
  });
});

// ── the shell ───────────────────────────────────────────────────────────────────────────────────────────────────────

const MACHINES_PAGE = 'The Machines page' as CopyText;

const shellRoutes: RouteObject[] = [
  {
    id: 'root',
    path: '/',
    Component: () => <AppShell />,
    children: [
      {
        id: 'page',
        children: [
          {
            id: 'fleet',
            path: ROUTE_SEGMENTS.fleet,
            handle: { pageId: 'fleet', titleKey: 'shell.routes.fleet' } satisfies PageRouteHandle,
            Component: () => <ShellHeader title={MACHINES_PAGE} />,
          },
        ],
      },
    ],
  },
];

function openShell(session: Session, listMachines: () => Promise<MachinesData>) {
  const { api, spies } = fakeApi({
    getSession: () => Promise.resolve(session),
    listMyOrganizations: () => Promise.resolve(MINE),
    listMachines,
  });
  renderRoutes(shellRoutes, {
    services: createTestServices({ api }),
    layout: createFakeLayoutController('expanded'),
    initialEntries: [paths.route('fleet')],
  });
  return spies;
}

const machinesLink = () =>
  within(screen.getByRole('navigation', { name: t('shell.primaryNav') })).queryByRole('link', {
    name: t('shell.routes.fleet'),
  });

describe('the shell for someone who is not an admin', () => {
  it('with a machine assigned: lists Machines and renders its page', async () => {
    openShell(sessionOf(false), () => Promise.resolve(listOf(HOST, ASSIGNED)));
    expect(await screen.findByRole('heading', { level: 1, name: MACHINES_PAGE })).toBeInTheDocument();
    await waitFor(() => {
      expect(machinesLink()).toBeInTheDocument();
    });
  });

  it('with only the machine the app runs on: no Machines, and its address is not found', async () => {
    openShell(sessionOf(false), () => Promise.resolve(listOf(HOST)));
    expect(await screen.findByRole('heading', { level: 1, name: t('shell.notFound.title') })).toBeInTheDocument();
    expect(machinesLink()).toBeNull();
  });

  it('a failed answer is none: no Machines, not found', async () => {
    openShell(sessionOf(false), () => Promise.reject(new Error('unavailable')));
    expect(await screen.findByRole('heading', { level: 1, name: t('shell.notFound.title') })).toBeInTheDocument();
    expect(machinesLink()).toBeNull();
  });

  it('while the answer is on its way the address waits: neither the page nor not-found', async () => {
    const spies = openShell(sessionOf(false), () => never());
    await waitFor(() => {
      expect(spies.listMachines).toHaveBeenCalled();
    });
    expect(await screen.findByText(t('shell.loadingPage'))).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: MACHINES_PAGE })).toBeNull();
    expect(screen.queryByRole('heading', { name: t('shell.notFound.title') })).toBeNull();
  });

  it('an admin is never asked: their start makes no machines request', async () => {
    const spies = openShell(sessionOf(true), () => Promise.resolve(listOf()));
    expect(await screen.findByRole('heading', { level: 1, name: MACHINES_PAGE })).toBeInTheDocument();
    expect(spies.listMachines).not.toHaveBeenCalled();
  });
});

// ── their Machines page ─────────────────────────────────────────────────────────────────────────────────────────────

function openPage(session: Session, machines: MachinesData) {
  const { api, spies } = fakeApi({
    getSession: () => Promise.resolve(session),
    listMyOrganizations: () => Promise.resolve(MINE),
    listMachines: () => Promise.resolve(machines),
    getFleet: () => never(),
    getFleetPolicy: () => never(),
    getMergeChecks: () => never(),
  });
  renderRoutes([{ path: `${paths.route('fleet')}/:${MACHINE_PARAM}?`, element: <FleetRoute /> }], {
    services: createTestServices({ api }),
    layout: createFakeLayoutController('expanded'),
    initialEntries: [paths.route('fleet')],
  });
  return spies;
}

describe('the Machines page of someone with machines assigned to them', () => {
  it('lists only theirs, never asks for the board, and offers nothing an admin decides', async () => {
    const spies = openPage(sessionOf(false), listOf(HOST, ASSIGNED));
    const region = await screen.findByRole('region', { name: t('fleet.regionLabel') });
    const list = await within(region).findByRole('list', { name: t('fleet.list.label') });
    // Theirs only: not the machine the app runs on, nor "This machine" standing in for it.
    const rows = within(list)
      .getAllByRole('listitem')
      .filter((item) => item.parentElement === list);
    expect(rows).toHaveLength(1);
    expect(within(list).getByRole('button', { name: ASSIGNED.name })).toBeInTheDocument();
    expect(within(list).queryByRole('button', { name: HOST.name })).toBeNull();
    expect(within(list).queryByRole('button', { name: t('fleet.route.badge.host') })).toBeNull();
    // The quiet line that says who decides, and no count of the machines they may not use.
    expect(screen.getByText(t('fleet.holder.intro'))).toBeInTheDocument();
    expect(screen.queryByText(t('fleet.intro'))).toBeNull();
    expect(screen.queryByText(t('machines.hidden', { count: '6' }))).toBeNull();
    // No Add a machine.
    expect(screen.queryByRole('button', { name: t('machines.add.button') })).toBeNull();

    // Its details: what they use it for, nothing of an admin's.
    const detail = await screen.findByRole('region', { name: ASSIGNED.name });
    expect(within(detail).getByText(t('machines.leases.title'))).toBeInTheDocument();
    expect(within(detail).queryByRole('heading', { name: t('machines.access.title') })).toBeNull();
    expect(within(detail).queryByLabelText(t('machines.ceiling.label'))).toBeNull();
    expect(within(detail).queryByRole('switch', { name: t('machines.optIn.label') })).toBeNull();
    expect(within(detail).queryByRole('button', { name: t('machines.kill.button') })).toBeNull();
    expect(within(detail).queryByRole('button', { name: t('machines.revoke.button') })).toBeNull();

    // The board, its policy and Merge checks are never asked for.
    expect(spies.getFleet).not.toHaveBeenCalled();
    expect(spies.getFleetPolicy).not.toHaveBeenCalled();
    expect(spies.getMergeChecks).not.toHaveBeenCalled();
  });

  it('says so when none is assigned any more (the empty state)', async () => {
    openPage(sessionOf(false), listOf(HOST));
    expect(await screen.findByText(t('fleet.holder.empty.title'))).toBeInTheDocument();
    expect(screen.getByText(t('fleet.holder.empty.description'))).toBeInTheDocument();
  });

  it('an admin’s page is as before: the board is asked for, Add a machine and the machine’s controls are there', async () => {
    const spies = openPage(sessionOf(true), listOf(ASSIGNED));
    await waitFor(() => {
      expect(spies.getFleet).toHaveBeenCalled();
    });
    expect(screen.getByText(t('fleet.intro'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('machines.add.button') })).toBeInTheDocument();
  });
});
