/**
 * The fleet board's part of a machine's details (ledger A1.10: "the card renders the bar and the queue"): the memory meters with the
 * reservation, what runs, what waits with its position and reason, and how jobs ended — worded from the structured
 * reasons, never the server's English.
 */
import { brand } from '#brand';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { FleetMachine } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { FleetPart } from '../../../../src/features/fleet/detail/FleetPart.tsx';
import { HUB_MACHINE } from '../../../../src/mocks/fleet.mock.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const GIB = 1024 ** 3;

function renderCard(machine: FleetMachine) {
  return render(
    <TestProviders services={createTestServices()}>
      <FleetPart machine={machine} historySince="2026-01-01T00:00:00.000Z" />
    </TestProviders>,
  );
}

describe('the fleet board’s part of a machine’s details', () => {
  it('shows the memory split and the reservation as meters', () => {
    renderCard(HUB_MACHINE);
    const meters = screen.getAllByRole('meter');
    const names = meters.map((meter) => meter.getAttribute('aria-label') ?? meter.textContent);
    expect(names.join(' | ')).toContain(brand.app.name);
    expect(names.join(' | ')).toMatch(/Everything else/);
    expect(names.join(' | ')).toContain(`Reserved for ${brand.app.name}`);
    const reserved = meters.find((meter) => (meter.getAttribute('aria-label') ?? '').includes('Reserved'));
    expect(reserved?.getAttribute('aria-valuenow')).toBe(String(12 * GIB));
    expect(reserved?.getAttribute('aria-valuemax')).toBe(String(16 * GIB));
    expect(screen.getByText('2 of 4 jobs · 6 of 8 cores')).toBeTruthy();
  });

  it('lists the queue in order with each job’s reason', () => {
    renderCard(HUB_MACHINE);
    const queue = screen.getAllByLabelText(t('fleet.queue.title')).find((element) => element.tagName === 'DL');
    if (queue === undefined) throw new Error('no queue list');
    const text = within(queue)
      .getAllByRole('term')
      .map((term) => term.textContent);
    expect(text).toEqual(['#1 Sandbox · web-app', '#2 Sandbox · search-index']);
    expect(within(queue).getByText(/^[\d.,]+ \S+ of [\d.,]+ \S+ reserved\.$/)).toBeTruthy();
    expect(within(queue).getByText(/^Behind 1 job: /)).toBeTruthy();
  });

  it('says how jobs ended: killed for thrashing at its cap, stopped when idle', () => {
    renderCard(HUB_MACHINE);
    expect(
      screen.getAllByText(/^Killed: thrashing at its .+ cap \(stalled on memory 16% of the last 20 s\)\.$/).length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText('Stopped: idle for 15 min.').length).toBeGreaterThan(0);
  });

  it('says plainly when a machine has no CPU cap, and when nothing runs or waits', () => {
    renderCard({
      ...HUB_MACHINE,
      engine: HUB_MACHINE.engine === null ? null : { ...HUB_MACHINE.engine, cpuCap: false, mode: 'rootless' },
      jobs: [],
      queue: [],
      recent: [],
    });
    expect(screen.getByText(t('fleet.badge.noCpuCap'))).toBeTruthy();
    expect(screen.getByText(t('fleet.jobs.none'))).toBeTruthy();
    expect(screen.getByText(t('fleet.queue.none'))).toBeTruthy();
  });
});
