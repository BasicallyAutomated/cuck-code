/**
 * The ONE Machines list (worker tunnel contract § 11), against the in-process MockBackend inside a memory router:
 * every machine the person may use in one list (GET /v1/machines merged with GET /v1/fleet by id), this machine
 * first; each row's state chip (Busy from a running job OR an open lease), its connection badge for every route, an
 * offline worker's last route, an older server (no `connection`) read from `online`; the open machine's details
 * beside the list, alone with Back on a phone, and an unknown id sent back to the list; the one "Add a machine" menu
 * opening both dialogs; the owner's controls; and one read failing alone.
 */
import { brand } from '#brand';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { paths } from '../../../../src/app/route-paths.ts';
import { t } from '../../../../src/copy/index.ts';
import { MachineList } from '../../../../src/features/fleet/list/MachineList.tsx';
import { mergeMachines, type MachineRow } from '../../../../src/features/fleet/list/merge.ts';
import { capacityText, routeBadge, routeSentences } from '../../../../src/features/fleet/list/words.ts';
import { cliCommand, levelText } from '../../../../src/features/fleet/machines/words.ts';
import { machinePath } from '../../../../src/features/fleet/params.ts';
import type { MachineAccessLevel } from '../../../../src/api/contract/index.ts';
import { generateFleet, HUB_MACHINE } from '../../../../src/mocks/fleet.mock.ts';
import {
  generateMachines,
  generateOlderServerMachines,
  SSH_NAS,
  WORKSTATION,
} from '../../../../src/mocks/machines.mock.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';
import { machineDetail, machineList, machineRow, renderMachines, shownDetail } from './harness.tsx';

const routes = (rows: readonly MachineRow[]) =>
  Object.fromEntries(rows.map((row) => [row.name, row.connection?.route ?? 'offline']));

describe('the merged list (pure)', () => {
  it('holds every machine of both reads once, this machine first, connected before offline, then by name', () => {
    const rows = mergeMachines(generateMachines(), generateFleet());
    expect(rows.map((row) => row.name)).toEqual([
      'This machine',
      'build-box',
      'small-pi',
      'vega',
      'workstation',
      'laptop',
      'lobby-kiosk',
    ]);
    expect(routes(rows)).toEqual({
      'This machine': 'host',
      'build-box': 'direct',
      'small-pi': 'hub-relay',
      vega: 'hub',
      workstation: 'direct',
      laptop: 'offline',
      'lobby-kiosk': 'offline',
    });
    // vega is one row: the paired machine AND the fleet board's vega (capacity, jobs).
    const vega = rows.find((row) => row.id === 'vega');
    expect(vega?.entry?.name).toBe('vega');
    expect(vega?.fleet?.label).toBe('vega');
  });

  it('reads an older server (no `connection`) from `online` and the board', () => {
    const rows = mergeMachines(generateOlderServerMachines(), generateFleet());
    expect(routes(rows)).toMatchObject({
      'This machine': 'host',
      workstation: 'direct',
      // An AutoHUB agent online with its own worker socket on the board, and one only the relay reaches.
      vega: 'direct',
      'small-pi': 'hub-relay',
      laptop: 'offline',
    });
    expect(rows.find((row) => row.name === 'laptop')?.lastRoute).toBeNull();
  });

  it('is Busy from an open lease as well as from a running job, and Online with neither', () => {
    const rows = mergeMachines(generateMachines(), generateFleet());
    const state = Object.fromEntries(rows.map((row) => [row.name, row.state]));
    // The workstation has leases and no fleet entry; vega runs a job and holds no lease.
    expect(state).toMatchObject({ workstation: 'busy', vega: 'busy', 'build-box': 'online', laptop: 'offline' });
    // The control: the same workstation with its leases ended is Online.
    const idle = mergeMachines({ ...generateMachines(), machines: [{ ...WORKSTATION, leases: [] }] }, undefined);
    expect(idle[0]?.state).toBe('online');
  });

  it('says how an offline worker last connected', () => {
    const rows = mergeMachines(generateMachines(), undefined);
    const sentence = (name: string) => routeSentences(t, rows.find((row) => row.name === name) as MachineRow);
    expect(String(sentence('lobby-kiosk')[0])).toMatch(/^Last connected .+, through AutoHUB\.$/);
    expect(String(sentence('laptop')[0])).toMatch(/^Last connected .+, over your network\.$/);
    expect(String(sentence('vega')[0])).toBe(String(t('fleet.route.detail.hub')));
  });

  it('never words a route like an access level (both show on one row)', () => {
    const rows = mergeMachines(
      { ...generateMachines(), machines: [...generateMachines().machines, SSH_NAS] },
      generateFleet(),
    );
    const levels: readonly MachineAccessLevel[] = ['none', 'sandbox', 'direct', 'full'];
    const levelWords = levels.map((level) => String(levelText(level)).toLowerCase());
    const routeWords = [
      ...rows.map((row) => String(routeBadge(t, row))),
      String(t('fleet.route.lastRoute.direct')),
      String(t('fleet.route.lastRoute.hub')),
    ].map((word) => word.toLowerCase());
    expect(routeWords.length).toBeGreaterThan(levels.length);
    for (const word of routeWords) expect(levelWords).not.toContain(word);
  });

  it('puts the fleet’s warning beside the state chip: pressure, paused, and none offline', () => {
    const fleet = generateFleet();
    const rows = mergeMachines(generateMachines(), fleet);
    // vega sheds load on the mock board; this machine runs normally.
    expect(rows.find((row) => row.id === 'vega')?.alert).toBe('pressure');
    expect(rows.find((row) => row.thisMachine)?.alert).toBeNull();
    const gone = { ...HUB_MACHINE, id: 'gone', label: 'gone', isHub: false, online: false };
    const paused = {
      ...fleet,
      machines: [...fleet.machines, gone].map((machine) => ({ ...machine, paused: true })),
    };
    const pausedRows = mergeMachines(generateMachines(), paused);
    expect(pausedRows.find((row) => row.id === 'vega')?.alert).toBe('paused');
    expect(pausedRows.find((row) => row.thisMachine)?.alert).toBe('paused');
    // An offline machine shows no warning, paused or not: its Offline chip is the whole story.
    const offline = pausedRows.find((row) => row.id === 'gone');
    expect(offline?.connection).toBeNull();
    expect(offline?.alert).toBeNull();
  });

  it('says a machine reached only by lease has no worker to report capacity', () => {
    const rows = mergeMachines(
      { ...generateMachines(), machines: [...generateMachines().machines, SSH_NAS] },
      generateFleet(),
    );
    const capacity = (name: string) => String(capacityText(t, rows.find((row) => row.name === name) as MachineRow));
    expect(capacity('small-pi')).toBe(String(t('fleet.list.capacityNoWorker')));
    expect(capacity('nas')).toBe(String(t('fleet.list.capacityNoWorker')));
    expect(capacity('workstation')).toBe(String(t('fleet.list.capacityUnknown')));
  });

  it('keeps this machine listed when the board could not be read, and adds none when it was', () => {
    const without = mergeMachines(generateMachines(), undefined, { hostName: 'This machine' });
    expect(without[0]).toMatchObject({ id: 'hub', name: 'This machine', thisMachine: true, fleet: null });
    expect(without[0]?.connection?.route).toBe('host');
    const withBoard = mergeMachines(generateMachines(), generateFleet(), { hostName: 'This machine' });
    expect(withBoard.filter((row) => row.thisMachine)).toHaveLength(1);
    expect(withBoard[0]?.fleet?.isHub).toBe(true);
  });
});

describe('the list component', () => {
  it('shows one connection badge per route, the SSH machine and the older-server shape included', () => {
    const rows = mergeMachines(
      { ...generateMachines(), machines: [...generateMachines().machines, SSH_NAS] },
      generateFleet(),
    );
    render(
      <TestProviders services={createTestServices()}>
        <MachineList rows={rows} selectedId="hub" onOpen={() => undefined} />
      </TestProviders>,
    );
    const list = screen.getByRole('list', { name: t('fleet.list.label') });
    for (const [name, badge] of [
      ['workstation', t('fleet.route.badge.direct')],
      ['vega', t('fleet.route.badge.hub')],
      ['small-pi', t('fleet.route.badge.hub-relay')],
      ['nas', t('fleet.route.badge.ssh')],
    ] as const) {
      const row = within(list).getByRole('button', { name }).closest('li');
      if (row === null) throw new Error(`no row for ${name}`);
      expect(within(row).getByText(String(badge))).toBeInTheDocument();
    }
    // The fleet's warning shows as a second chip on the row it applies to, and only there.
    const vegaRow = within(list).getByRole('button', { name: 'vega' }).closest('li');
    if (vegaRow === null) throw new Error('no vega row');
    expect(within(vegaRow).getByText(String(t('fleet.state.pressure')))).toBeInTheDocument();
    expect(within(list).getAllByText(String(t('fleet.state.pressure')))).toHaveLength(1);
    // An offline row says when and how it last connected, not a second "offline" badge.
    const laptop = within(list).getByRole('button', { name: 'laptop' }).closest('li');
    if (laptop === null) throw new Error('no laptop row');
    expect(within(laptop).queryByText(String(t('fleet.route.badge.offline')))).not.toBeInTheDocument();
    expect(within(laptop).getByText(/^Last connected .+, over your network\.$/)).toBeInTheDocument();
    // This machine's name already says what its route is: no second "This machine" beside it.
    const host = within(list).getByRole('button', { name: 'This machine' }).closest('li');
    expect(host === null ? [] : within(host).getAllByText(String(t('fleet.route.badge.host')))).toHaveLength(1);
  });
});

describe('the Machines page', () => {
  it('lists every machine in one list, with the first one’s details beside it, and counts the hidden', async () => {
    const { region } = await renderMachines();
    const rows = within(machineList())
      .getAllByRole('listitem')
      .filter((item) => item.parentElement === machineList());
    expect(rows).toHaveLength(8);
    // No second list of the same machines any more.
    expect(screen.queryByRole('heading', { name: 'Paired machines' })).not.toBeInTheDocument();
    expect(shownDetail('This machine')).toBeInTheDocument();
    expect(within(machineRow('vega')).getByText(t('fleet.route.badge.hub'))).toBeInTheDocument();
    expect(within(machineRow('workstation')).getByText(t('fleet.state.busy'))).toBeInTheDocument();
    expect(within(machineRow('workstation')).getByText(t('fleet.list.capacityUnknown'))).toBeInTheDocument();
    expect(within(machineRow('workstation')).getByText(t('fleet.list.leases.other', { count: '2' }))).toBeTruthy();
    expect(within(region).getByText(t('machines.hidden', { count: '1' }))).toBeInTheDocument();
  });

  it('shows a machine’s fleet part and its paired part together, and what its route means', async () => {
    await renderMachines();
    const vega = await machineDetail('vega');
    expect(within(vega).getByText(t('fleet.route.detail.hub'))).toBeInTheDocument();
    expect(within(vega).getByText(t('fleet.board.step.shedding'))).toBeInTheDocument();
    expect(within(vega).getByRole('switch', { name: t('machines.optIn.label') })).toBeInTheDocument();
    expect(within(vega).getByText(t('machines.badge.fromHub'))).toBeInTheDocument();
    const kiosk = await machineDetail('lobby-kiosk');
    expect(within(kiosk).getByText(/^Last connected .+, through AutoHUB\.$/)).toBeInTheDocument();
    expect(within(kiosk).getByText(t('fleet.list.capacityUnknown'))).toBeInTheDocument();
  });

  it('opens both ways to add a machine from the one menu', async () => {
    await renderMachines();
    await userEvent.click(screen.getByRole('button', { name: t('machines.add.button') }));
    await userEvent.click(await screen.findByRole('menuitem', { name: t('machines.add.code') }));
    const pair = await screen.findByRole('dialog', { name: t('machines.pair.title') });
    const command = cliCommand(brand.app);
    expect(command).not.toBe('');
    expect(within(pair).getAllByText(`${command} worker pair K7Q2M9XD`).length).toBeGreaterThan(0);
    await userEvent.click(within(pair).getByRole('button', { name: t('machines.pair.done') }));
    await userEvent.click(screen.getByRole('button', { name: t('machines.add.button') }));
    await userEvent.click(await screen.findByRole('menuitem', { name: t('machines.add.ssh') }));
    expect(await screen.findByRole('dialog', { name: t('machines.ssh.add.title') })).toBeInTheDocument();
  });

  it('shows no owner controls on a machine the person may only use', async () => {
    await renderMachines();
    const buildBox = await machineDetail('build-box');
    expect(within(buildBox).queryByRole('switch')).not.toBeInTheDocument();
    expect(within(buildBox).queryByRole('button', { name: t('machines.revoke.button') })).not.toBeInTheDocument();
    expect(within(buildBox).getByText(new RegExp(t('machines.reason.granted')))).toBeInTheDocument();
  });

  it('turns the opt-in on, ends a lease, asks before the kill switch and revoke', async () => {
    const { router } = await renderMachines();
    const laptop = await machineDetail('laptop');
    const optIn = within(laptop).getByRole('switch', { name: t('machines.optIn.label') });
    expect(optIn).not.toBeChecked();
    await userEvent.click(optIn);
    await waitFor(() => {
      expect(within(shownDetail('laptop')).getByRole('switch')).toBeChecked();
    });

    const workstation = await machineDetail('workstation');
    const endLabel = t('machines.leases.endLabel', { purpose: 'Session · docs-site' });
    await userEvent.click(within(workstation).getByRole('button', { name: endLabel }));
    await waitFor(() => {
      expect(within(shownDetail('workstation')).queryByRole('button', { name: endLabel })).not.toBeInTheDocument();
    });
    await userEvent.click(within(shownDetail('workstation')).getByRole('button', { name: t('machines.kill.button') }));
    const kill = await screen.findByRole('alertdialog', { name: t('machines.kill.title', { machine: 'workstation' }) });
    await userEvent.click(within(kill).getByRole('button', { name: t('machines.kill.confirm') }));
    await waitFor(() => {
      expect(within(shownDetail('workstation')).getByText(t('machines.leases.none'))).toBeInTheDocument();
    });

    await machineDetail('laptop');
    expect(router.state.location.pathname).toBe(machinePath('machine-laptop'));
    await userEvent.click(within(shownDetail('laptop')).getByRole('button', { name: t('machines.revoke.button') }));
    const revoke = await screen.findByRole('alertdialog', { name: t('machines.revoke.title', { machine: 'laptop' }) });
    await userEvent.click(within(revoke).getByRole('button', { name: t('machines.revoke.confirm') }));
    // It leaves the list, and its address goes back to the list.
    await waitFor(() => {
      expect(within(machineList()).queryByRole('button', { name: 'laptop' })).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(paths.route('fleet'));
    });
  });

  it('on a phone shows the list alone, and one machine alone with Back', async () => {
    await renderMachines({ layout: 'compact' });
    expect(machineList()).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'This machine' })).not.toBeInTheDocument();
    await userEvent.click(within(machineRow('vega')).getByRole('button', { name: 'vega' }));
    expect(await screen.findByRole('region', { name: 'vega' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: t('fleet.list.label') })).not.toBeInTheDocument();
    const back = screen.getByRole('button', { name: t('fleet.list.back') });
    await userEvent.click(back);
    expect(await screen.findByRole('list', { name: t('fleet.list.label') })).toBeInTheDocument();
  });

  it('opens a machine from its address (a deep link)', async () => {
    await renderMachines({ path: machinePath('vega') });
    expect(shownDetail('vega')).toBeInTheDocument();
  });

  it('sends an address the list does not hold (revoked, an old link) back to the list', async () => {
    const { router } = await renderMachines({ path: machinePath('machine-gone') });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(paths.route('fleet'));
    });
  });

  it('keeps showing what one read has when the other fails, and says what is missing', async () => {
    await renderMachines({ endpoints: { listMachines: { variant: 'error' } } });
    expect(screen.getByText(t('fleet.list.partialMachines'))).toBeInTheDocument();
    expect(within(machineList()).getByRole('button', { name: 'This machine' })).toBeInTheDocument();
    expect(within(machineList()).queryByRole('button', { name: 'workstation' })).not.toBeInTheDocument();
  });

  it('lists the paired machines without capacity when the board fails, this machine and its trees still there', async () => {
    await renderMachines({ endpoints: { getFleet: { variant: 'error' } } });
    expect(screen.getByText(t('fleet.list.partialFleet'))).toBeInTheDocument();
    expect(within(machineRow('vega')).getByText(t('fleet.list.capacityUnknown'))).toBeInTheDocument();
    expect(within(machineRow('small-pi')).getByText(t('fleet.list.capacityNoWorker'))).toBeInTheDocument();
    const host = await machineDetail('This machine');
    expect(within(host).getByRole('heading', { name: t('worktrees.devicePanel.title') })).toBeInTheDocument();
  });

  it('keeps a paired machine’s address while its read has failed (the retry may bring it)', async () => {
    const { router } = await renderMachines({
      path: machinePath('machine-laptop'),
      endpoints: { listMachines: { variant: 'error' } },
    });
    expect(screen.getByText(t('fleet.list.partialMachines'))).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(router.state.location.pathname).toBe(machinePath('machine-laptop'));
  });

  it('keeps a paired machine’s address on a phone while its read has failed, showing the list', async () => {
    const { router } = await renderMachines({
      path: machinePath('machine-laptop'),
      layout: 'compact',
      endpoints: { listMachines: { variant: 'error' } },
    });
    expect(machineList()).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(router.state.location.pathname).toBe(machinePath('machine-laptop'));
  });
});
