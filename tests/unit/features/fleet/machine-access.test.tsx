/**
 * A machine's access on the Machines page (2026-11-29). One computer reached three ways (the live list's shape: its AutoHUB
 * agent, an SSH target, a worker paired with a code) is one machine in the list; whichever of its connections is open,
 * its details start with every connection's level, each labelled with how it is reached, and changing one sends that
 * connection's `PATCH /v1/machines/:id { ceiling }`. A connection the fleet board reports shows it before the board's
 * part, never under it. Against the in-process MockBackend, on a wide screen and a phone.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { MachineEntry } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { accessConnections, connectionVia } from '../../../../src/features/fleet/machines/access.ts';
import {
  BUILD_BOX,
  MACHINE_DEVICES,
  STUDIO_AGENT,
  STUDIO_SSH,
  STUDIO_WORKER,
  VEGA,
  VEGA_SSH,
} from '../../../../src/mocks/machines.mock.ts';
import { machineDetail, machineList, renderMachines } from './harness.tsx';

/** A connection's level select, labelled with its name and how it reaches the machine. */
const levelLabel = (machine: MachineEntry): string =>
  String(
    t('machines.access.labelFor', {
      name: machine.name,
      via: String(t(`machines.access.via.${connectionVia(machine)}`)),
    }),
  );

const STUDIO = [STUDIO_AGENT, STUDIO_SSH, STUDIO_WORKER] as const;
const withDevice = (machine: MachineEntry, deviceId: string): MachineEntry => ({ ...machine, deviceId });

describe('the connections a machine’s details set the level of (pure)', () => {
  const entries = STUDIO.map((machine) => withDevice(machine, 'device-studio-pc'));

  it('lists the open connection first, then the machine’s others in its order, each it manages with a ceiling', () => {
    const [agent, ssh, worker] = entries;
    if (agent === undefined || ssh === undefined || worker === undefined) throw new Error('studio entries');
    expect(accessConnections(ssh, MACHINE_DEVICES, entries).map((entry) => entry.id)).toEqual([
      STUDIO_SSH.id,
      STUDIO_AGENT.id,
      STUDIO_WORKER.id,
    ]);
    // One the person may only use, or one an older server sends without a ceiling, has no level to set here.
    const others = [agent, { ...ssh, canManage: false }, (({ ceiling: _ceiling, ...rest }) => rest)(worker)];
    expect(accessConnections(agent, MACHINE_DEVICES, others).map((entry) => entry.id)).toEqual([STUDIO_AGENT.id]);
    expect(accessConnections(withDevice(BUILD_BOX, 'device-build-box'), MACHINE_DEVICES, entries)).toEqual([]);
  });

  it('says how each connection reaches the machine', () => {
    expect(STUDIO.map(connectionVia)).toEqual(['agent', 'ssh', 'worker']);
    expect([VEGA, VEGA_SSH].map(connectionVia)).toEqual(['agent', 'ssh']);
  });
});

describe('the Machines page', () => {
  it('sets each connection’s level of a machine reached three ways from its details', async () => {
    const { api } = await renderMachines();
    const update = vi.spyOn(api, 'updateMachine');
    // The three connections sit under their one machine in the list.
    const studio = within(machineList()).getByRole('list', {
      name: t('machines.device.connectionsOf', { name: 'Office PC' }),
    });
    expect(
      within(studio)
        .getAllByRole('heading')
        .map((heading) => heading.textContent),
    ).toEqual(expect.arrayContaining(['Office PC', 'studio-wsl', 'STUDIO-DESKTOP']));

    const detail = await machineDetail('Office PC');
    const access = within(detail).getByRole('region', { name: t('machines.access.title') });
    expect(within(access).getByText(t('machines.access.noteSeveral'))).toBeInTheDocument();
    expect(within(access).getAllByRole('combobox')).toHaveLength(3);
    expect(within(access).getByLabelText(levelLabel(STUDIO_AGENT))).toHaveValue('direct');
    expect(within(access).getByLabelText(levelLabel(STUDIO_SSH))).toHaveValue('full');
    expect(within(access).getByLabelText(levelLabel(STUDIO_WORKER))).toHaveValue('sandbox');
    // Each keeps its explanation.
    expect(within(access).getByText(t('machines.ceiling.hint.full'))).toBeInTheDocument();

    await userEvent.selectOptions(within(access).getByLabelText(levelLabel(STUDIO_SSH)), 'sandbox');
    expect(update).toHaveBeenCalledWith(STUDIO_SSH.id, { ceiling: 'sandbox' });
    await waitFor(() => {
      expect(within(access).getByLabelText(levelLabel(STUDIO_SSH))).toHaveValue('sandbox');
    });

    // From another of its connections, the same three; its own first.
    const worker = await machineDetail('STUDIO-DESKTOP');
    const workerAccess = within(worker).getByRole('region', { name: t('machines.access.title') });
    expect(within(workerAccess).getAllByRole('combobox')[0]).toBe(
      within(workerAccess).getByLabelText(levelLabel(STUDIO_WORKER)),
    );
    await userEvent.selectOptions(within(workerAccess).getByLabelText(levelLabel(STUDIO_WORKER)), 'direct');
    expect(update).toHaveBeenCalledWith(STUDIO_WORKER.id, { ceiling: 'direct' });
    await userEvent.selectOptions(within(workerAccess).getByLabelText(levelLabel(STUDIO_AGENT)), 'full');
    expect(update).toHaveBeenCalledWith(STUDIO_AGENT.id, { ceiling: 'full' });
    expect(update).toHaveBeenCalledTimes(3);
  });

  it('shows the level before the fleet board’s part of a connected worker, and none on a machine it may only use', async () => {
    await renderMachines();
    const vega = await machineDetail('vega');
    const access = within(vega).getByRole('region', { name: t('machines.access.title') });
    const board = within(vega).getByText(t('fleet.board.step.shedding'));
    expect(access.compareDocumentPosition(board) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(access).getByLabelText(levelLabel(VEGA))).toHaveValue('direct');
    expect(within(access).getByLabelText(levelLabel(VEGA_SSH))).toHaveValue('full');

    // A machine of one connection keeps the plain label.
    const workstation = await machineDetail('workstation');
    expect(within(workstation).getByLabelText(t('machines.ceiling.label'))).toHaveValue('full');
    expect(within(workstation).getByText(t('machines.access.note'))).toBeInTheDocument();

    const buildBox = await machineDetail('build-box');
    expect(within(buildBox).queryByRole('region', { name: t('machines.access.title') })).not.toBeInTheDocument();
  });

  it('on a phone, a connection’s details alone start with the machine’s levels', async () => {
    const { api } = await renderMachines({ layout: 'compact' });
    const update = vi.spyOn(api, 'updateMachine');
    await userEvent.click(within(machineList()).getByRole('button', { name: 'studio-wsl' }));
    const detail = await screen.findByRole('region', { name: 'studio-wsl' });
    expect(screen.queryByRole('list', { name: t('fleet.list.label') })).not.toBeInTheDocument();
    const access = within(detail).getByRole('region', { name: t('machines.access.title') });
    expect(within(access).getAllByRole('combobox')).toHaveLength(3);
    await userEvent.selectOptions(within(access).getByLabelText(levelLabel(STUDIO_AGENT)), 'none');
    expect(update).toHaveBeenCalledWith(STUDIO_AGENT.id, { ceiling: 'none' });
  });
});
