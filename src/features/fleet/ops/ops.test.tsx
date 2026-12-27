/**
 * The board's operations view (A3.25–A3.28): the idle-while-waiting alarm names the pin per idle machine and when it
 * moves; an inversion names both jobs and their ranks; orphans say what happened to each; a machine's notes show
 * their author and date, mark an AI-written one, and an edit sends the revision it read.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { ApiClient } from '../../../api/index.ts';
import { t } from '../../../copy/index.ts';
import { generateFleet } from '../../../mocks/fleet.mock.ts';
import { createTestServices, TestProviders } from '../../../../tests/unit/shell/harness.tsx';
import { MachineNotes } from './MachineNotes.tsx';
import { Operations } from './Operations.tsx';

describe('what needs a look', () => {
  it('names the pin of a job waiting while vega sits idle, the inversion and the orphans', () => {
    render(
      <TestProviders services={createTestServices()}>
        <Operations data={generateFleet()} />
      </TestProviders>,
    );
    const alarms = screen.getByLabelText(t('fleet.ops.alarms.title'));
    expect(within(alarms).getByText(/^vega is idle: pinned to This machine for no stated reason$/)).toBeTruthy();
    expect(within(alarms).getByText(/moves to a fit machine at/)).toBeTruthy();
    expect(
      screen.getByText(
        /Fix · the test gate \(Unblocking\) waits on This machine behind Tests · nightly e2e \(Background\)/,
      ),
    ).toBeTruthy();
    const orphans = screen.getByLabelText(t('fleet.ops.orphans.title'));
    expect(within(orphans).getByText(t('fleet.ops.orphans.outcome.stopped'))).toBeTruthy();
    expect(within(orphans).getByText(t('fleet.ops.orphans.outcome.finished'))).toBeTruthy();
    expect(within(orphans).getByText(/Output kept in logs\/job-build\.log/)).toBeTruthy();
  });

  it('says nothing is stuck when there is nothing', () => {
    const data = { ...generateFleet(), alarms: [], inversions: [], orphans: [] };
    render(
      <TestProviders services={createTestServices()}>
        <Operations data={data} />
      </TestProviders>,
    );
    expect(screen.getByText(t('fleet.ops.none'))).toBeTruthy();
  });
});

describe('a machine’s notes', () => {
  it('marks the AI-written note, shows its revision, and edits with the revision it read', async () => {
    const vega = generateFleet().machines.find((machine) => machine.id === 'vega');
    if (vega === undefined) throw new Error('no vega');
    const edits: unknown[][] = [];
    const api = new Proxy({} as ApiClient, {
      get: (_target, property) => {
        if (property === 'subscribe') return () => () => undefined;
        if (property === 'editFleetNote')
          return (...args: unknown[]) => {
            edits.push(args);
            return Promise.resolve(vega.notes?.[1]);
          };
        return () => Promise.reject(new Error('not in this test'));
      },
    });
    const services = createTestServices({ api });
    render(
      <TestProviders services={services}>
        <MachineNotes machine={vega} />
      </TestProviders>,
    );
    expect(screen.getByText(t('fleet.ops.notes.ai'))).toBeTruthy();
    expect(screen.getByText(/edited · revision 2/)).toBeTruthy();
    expect(screen.getByText('docker')).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getAllByRole('button', { name: t('fleet.ops.notes.edit') })[1] as HTMLElement);
    const dialog = await screen.findByRole('dialog');
    const field = within(dialog).getByRole('textbox');
    await user.clear(field);
    await user.type(field, 'Has Docker and Firefox.');
    await user.click(within(dialog).getByRole('button', { name: t('fleet.ops.notes.save') }));
    await waitFor(() => {
      expect(edits[0]?.slice(0, 3)).toEqual([
        'vega',
        'note-vm-docker',
        { body: 'Has Docker and Firefox.', revision: 2 },
      ]);
    });
  });
});
