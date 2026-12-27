/**
 * The full fleet board (ledger A3.11) against the in-process mock backend: per-machine enforcement (hard, best
 * effort, not capped; GPU admission only), the pressure ladder's step, a frozen job, each job linking to its session,
 * the schedule with the window in force, the 24-hour history and events, the queue for any machine, and the
 * controls (pause, stop) changing the card. The schedule form's pure half is checked too.
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { sessionHref } from '../../../../src/features/fleet/board/index.ts';
import { hhmm, minutesOf, scheduleOf } from '../../../../src/features/fleet/board/schedule-form.ts';
import { machineList, renderMachines } from './harness.tsx';

async function renderBoard() {
  await renderMachines();
  // The machine's name in the Machines list; the fleet policy panel also names each machine once its lazy query
  // lands, so this waits for at least one match rather than exactly one.
  await screen.findAllByRole('button', { name: 'vega' });
}

/** A machine's details (the pane beside the Machines list), opened from its row first when it is not shown. */
const card = (label: string): HTMLElement => {
  const shown = screen.queryByRole('region', { name: label });
  if (shown !== null) return shown;
  fireEvent.click(within(machineList()).getByRole('button', { name: label }));
  return screen.getByRole('region', { name: label });
};

describe('the full fleet board', () => {
  it('shows how firmly each machine holds a job, its GPU and the pressure step', async () => {
    await renderBoard();
    const vega = within(card('vega'));
    expect(vega.getByText(t('fleet.board.step.shedding'))).toBeTruthy();
    expect(vega.getAllByText(t('fleet.board.enforcement.weak')).length).toBe(2);
    expect(vega.getByText(t('fleet.board.enforcement.gpuWeak'))).toBeTruthy();
    expect(vega.getByText(/NVIDIA GeForce RTX 3080: .+ of .+ in use/)).toBeTruthy();
    const hub = within(card('This machine'));
    expect(hub.getAllByText(t('fleet.board.enforcement.hard')).length).toBe(3);
  });

  it('marks a frozen job and links each job to its session', async () => {
    await renderBoard();
    const vega = within(card('vega'));
    expect(vega.getByText(t('fleet.board.frozen'))).toBeTruthy();
    expect(vega.getAllByText(t('fleet.board.containment.direct')).length).toBeGreaterThan(0);
    const link = within(card('This machine')).getByRole('link', { name: t('fleet.board.openSession') });
    expect(link.getAttribute('href')).toBe('/code?project=project-api&session=session-api-tests');
    expect(sessionHref({ projectId: 'p', sessionId: null })).toBeNull();
  });

  it('shows the schedule with the window in force, the history and the events', async () => {
    await renderBoard();
    const vega = within(card('vega'));
    expect(vega.getByText(/Mon Tue Wed Thu Fri Sat Sun, 22:00–06:00 \(America\/Chicago\)/)).toBeTruthy();
    expect(vega.getByText(t('fleet.board.schedule.active', { window: 'night' }))).toBeTruthy();
    expect(vega.getByRole('figure', { name: t('fleet.board.history.label', { machine: 'vega' }) })).toBeTruthy();
    expect(vega.getByText(t('fleet.board.events.frozen'))).toBeTruthy();
    expect(within(card('This machine')).getByText(t('fleet.board.schedule.none'))).toBeTruthy();
  });

  it('lists jobs waiting for any machine with the closest machine’s reason', async () => {
    await renderBoard();
    expect(screen.getByText('#1 Job · thumbnails (GPU)')).toBeTruthy();
    expect(screen.getByText(/^vega: The machine is under memory pressure \(28% stalled\)\.$/)).toBeTruthy();
    expect(screen.getByText(t('fleet.board.waiting.gpu'))).toBeTruthy();
  });

  it('pauses admissions and stops a job from the board', async () => {
    const user = userEvent.setup();
    await renderBoard();
    const hub = within(card('This machine'));
    await user.click(hub.getByRole('button', { name: t('fleet.board.pause') }));
    await waitFor(() => {
      expect(within(card('This machine')).getByRole('button', { name: t('fleet.board.resume') })).toBeTruthy();
    });
    const stop = t('fleet.board.stop', { job: 'Sandbox · docs-site' });
    await user.click(within(card('This machine')).getByRole('button', { name: stop }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: stop }));
    await waitFor(() => {
      expect(card('This machine').querySelector('[data-fleet-job="job-docs-build"]')).toBeNull();
    });
    expect(within(card('This machine')).getAllByText(t('fleet.recent.end.stoppedByPerson')).length).toBeGreaterThan(0);
  });
});

describe('the schedule form', () => {
  it('reads and writes HH:MM, 24:00 only as an end', () => {
    expect(minutesOf('08:30')).toBe(510);
    expect(minutesOf('24:00')).toBeNull();
    expect(minutesOf('24:00', true)).toBe(1440);
    expect(minutesOf('8:61')).toBeNull();
    expect(hhmm(1320)).toBe('22:00');
  });

  it('turns rows into a schedule, or names the first incomplete row', () => {
    const row = { id: 'w', days: ['1', '5'] as const, from: '22:00', to: '06:00', memoryGiB: 8, cores: 4, jobs: 2 };
    expect(scheduleOf('UTC', [row])).toEqual({
      schedule: {
        timeZone: 'UTC',
        windows: [
          {
            id: 'w',
            days: [1, 5],
            startMinute: 1320,
            endMinute: 360,
            reservation: { memoryBytes: 8 * 1024 ** 3, cores: 4, maxJobs: 2 },
          },
        ],
      },
    });
    expect(scheduleOf('UTC', [row, { ...row, from: 'soon' }])).toEqual({ badRow: 1 });
    expect(scheduleOf('UTC', [{ ...row, days: [] }])).toEqual({ badRow: 0 });
  });
});
