/**
 * The Machines page for someone whose last machine was unassigned (accounts phase 5, the phase 5 walk: they got "Page not
 * found"). The tab still goes from their nav, but its address says what changed, under the page's title: "You don't
 * have any machines now. An admin decides who uses each machine.", with a way back to Code (the fleet manifest's
 * `nav.notShown`, the shell's PageGate). This device remembers who had a machine (src/app/shell/account/
 * machines-held.ts), so it says so after a reload too; someone who never had one here still gets "not found".
 */
import { QueryClient } from '@tanstack/react-query';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type { RouteObject } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import type { MachineEntry, MachinesData, MyOrganizationList, Session } from '../../../src/api/contract/index.ts';
import { paths, ROUTE_SEGMENTS } from '../../../src/app/routes.ts';
import { accountAccessOf } from '../../../src/app/shell/account/account-access.ts';
import { MACHINES_QUERY_KEY } from '../../../src/app/shell/account/admins-only.ts';
import { heldMachinesBefore, rememberHeldMachines } from '../../../src/app/shell/account/machines-held.ts';
import { AppShell } from '../../../src/app/shell/AppShell.tsx';
import { ShellHeader } from '../../../src/app/shell/index.ts';
import type { PageRouteHandle } from '../../../src/app/shell/route-handle.ts';
import { t, type CopyText } from '../../../src/copy/index.ts';
import { asSafeStorage } from '../../../src/platform/index.ts';
import { SMALL_PI, WORKSTATION } from '../../../src/mocks/machines.mock.ts';
import { fakeApi, ME, sessionOf } from '../accounts/harness.tsx';
import {
  createFakeLayoutController,
  createFakePlatform,
  createTestServices,
  renderRoutes,
  type FakePlatform,
} from './harness.tsx';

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
const HOST: MachineEntry = { ...WORKSTATION, id: 'machine-host', name: 'host-agent', isHubHost: true };
const listOf = (...machines: MachineEntry[]): MachinesData => ({
  machines,
  hidden: 0,
  generatedAt: '2026-12-06T10:00:00.000Z',
  devices: [],
});

const MACHINES_PAGE = 'The Machines page' as CopyText;
const routes: RouteObject[] = [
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

/** The app at /fleet on a device (its storage), the engine answering `machines()` for GET /v1/machines. */
function open(platform: FakePlatform, session: Session, machines: () => MachinesData) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { api } = fakeApi({
    getSession: () => Promise.resolve(session),
    listMyOrganizations: () => Promise.resolve(MINE),
    listMachines: () => Promise.resolve(machines()),
  });
  renderRoutes(routes, {
    services: createTestServices({ api, platform, queryClient }),
    layout: createFakeLayoutController('expanded'),
    initialEntries: [paths.route('fleet')],
  });
  return queryClient;
}

const machinesLink = () =>
  within(screen.getByRole('navigation', { name: t('shell.primaryNav') })).queryByRole('link', {
    name: t('shell.routes.fleet'),
  });

/** What the page says to them: its title, the heading and sentence, and the link to Code. */
async function expectNoMachinesNow() {
  expect(await screen.findByText(t('shell.notShown.machines.heading'))).toBeInTheDocument();
  expect(screen.getByRole('heading', { level: 1, name: t('shell.routes.fleet') })).toBeInTheDocument();
  expect(screen.getByText(t('shell.notShown.machines.description'))).toBeInTheDocument();
  const code = screen.getByRole('link', { name: t('shell.notFound.action', { page: t('shell.routes.code') }) });
  expect(code).toHaveAttribute('href', paths.route('code'));
  expect(screen.queryByRole('heading', { name: t('shell.notFound.title') })).toBeNull();
  expect(screen.queryByRole('heading', { name: MACHINES_PAGE })).toBeNull();
  expect(machinesLink()).toBeNull();
}

describe('someone whose last machine is unassigned', () => {
  it('on the page when it happens: told they have none now, with a way back to Code; the tab goes', async () => {
    const platform = createFakePlatform();
    let answer = listOf(HOST, SMALL_PI);
    const queryClient = open(platform, sessionOf(false), () => answer);
    expect(await screen.findByRole('heading', { level: 1, name: MACHINES_PAGE })).toBeInTheDocument();
    await waitFor(() => {
      expect(machinesLink()).toBeInTheDocument();
    });

    // An admin unassigns their machine; the app reads GET /v1/machines again.
    answer = listOf(HOST);
    await queryClient.invalidateQueries({ queryKey: MACHINES_QUERY_KEY });
    await expectNoMachinesNow();
  });

  it('after a reload on the same device: the same words, not "not found"', async () => {
    const platform = createFakePlatform();
    open(platform, sessionOf(false), () => listOf(HOST, SMALL_PI));
    expect(await screen.findByRole('heading', { level: 1, name: MACHINES_PAGE })).toBeInTheDocument();
    cleanup();

    open(platform, sessionOf(false), () => listOf(HOST));
    await expectNoMachinesNow();
  });

  it('someone who never had a machine on this device still gets "not found"', async () => {
    const platform = createFakePlatform();
    // Another person of the device had one.
    rememberHeldMachines(asSafeStorage(platform.storage), 'user-other');
    open(platform, sessionOf(false), () => listOf(HOST));
    expect(await screen.findByRole('heading', { level: 1, name: t('shell.notFound.title') })).toBeInTheDocument();
    expect(screen.queryByText(t('shell.notShown.machines.heading'))).toBeNull();
  });
});

describe('the rule', () => {
  it('is someone with none now who had one before; never an admin, nor someone holding one', () => {
    const member = sessionOf(false).user;
    expect(accountAccessOf(member, MINE, false, true).hadMachines).toBe(true);
    expect(accountAccessOf(member, MINE, false, false).hadMachines).toBeUndefined();
    expect(accountAccessOf(member, MINE, true, true).hadMachines).toBeUndefined();
    expect(accountAccessOf(sessionOf(true).user, MINE, false, true).hadMachines).toBeUndefined();
  });

  it('the device remembers up to 20 people, the newest last; storage holding anything else is nobody', () => {
    const storage = asSafeStorage(createFakePlatform().storage);
    for (let index = 0; index < 22; index++) rememberHeldMachines(storage, `user-${String(index)}`);
    expect(heldMachinesBefore(storage, 'user-0')).toBe(false);
    expect(heldMachinesBefore(storage, 'user-1')).toBe(false);
    expect(heldMachinesBefore(storage, 'user-2')).toBe(true);
    expect(heldMachinesBefore(storage, 'user-21')).toBe(true);
    // Noted again, an old one is the newest and stays.
    rememberHeldMachines(storage, 'user-2');
    for (let index = 22; index < 41; index++) rememberHeldMachines(storage, `user-${String(index)}`);
    expect(heldMachinesBefore(storage, 'user-2')).toBe(true);
    expect(heldMachinesBefore(storage, 'user-3')).toBe(false);

    const broken = asSafeStorage(createFakePlatform().storage);
    broken.set(STORAGE_KEYS.machinesHeld, '{"v":1,"data":[1,2]}');
    expect(heldMachinesBefore(broken, '1')).toBe(false);
  });
});
