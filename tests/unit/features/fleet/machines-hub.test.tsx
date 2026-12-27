/**
 * L.20 and P.23 in a machine's details: a machine from the linked AutoHUB says so, shows its notes from AutoHUB, and
 * offers no Revoke (AutoHUB provides it); in local mode the ceiling is the one control, and this app's own
 * machine, merged with its agent, keeps Revoke.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { MachineEntry } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { MachineAccess } from '../../../../src/features/fleet/machines/MachineAccess.tsx';
import { MachineBadges, MachineFacts, MachinePart } from '../../../../src/features/fleet/machines/MachinePart.tsx';
import { LAPTOP } from '../../../../src/mocks/machines.mock.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];

afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

const HUB: NonNullable<MachineEntry['hub']> = {
  agentId: 'agent-1',
  merged: false,
  maxLevel: 'direct',
  routes: ['relay'],
  notes: [{ id: 'n1', body: 'Reboots at 3 am.', authorName: 'Riley', ai: true, updatedAt: '2026-11-18T00:00:00.000Z' }],
};

const AGENT: MachineEntry = {
  ...LAPTOP,
  id: 'hub-0123456789abcdef01234567',
  name: 'Workshop PC',
  online: true,
  workerEnabled: true,
  level: 'direct',
  levelReason: 'hub_limit',
  ceiling: 'full',
  hub: HUB,
};

function renderItem(machine: MachineEntry) {
  const apiHandle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(apiHandle);
  render(
    <TestProviders services={createTestServices({ api: apiHandle.client, apiHandle })}>
      <section aria-label="machine">
        <MachineBadges machine={machine} />
        <MachineFacts machine={machine} />
        <MachineAccess machine={machine} />
        <MachinePart machine={machine} />
      </section>
    </TestProviders>,
  );
  return screen.getByRole('region', { name: 'machine' });
}

describe('a machine’s details with AutoHUB agents', () => {
  it('marks an agent as from AutoHUB, shows its notes and the ceiling, and offers no Revoke', () => {
    const item = renderItem(AGENT);
    expect(within(item).getByText(t('machines.badge.fromHub'))).toBeInTheDocument();
    expect(within(item).getByText(new RegExp(t('machines.reason.hub_limit')))).toBeInTheDocument();
    expect(within(item).getByText(t('machines.hub.notesTitle'))).toBeInTheDocument();
    expect(within(item).getByText('Reboots at 3 am.')).toBeInTheDocument();
    expect(within(item).getByText(t('machines.hub.noteByAi', { name: 'Riley' }))).toBeInTheDocument();
    expect(within(item).getByLabelText(t('machines.ceiling.label'))).toBeInTheDocument();
    expect(within(item).queryByRole('button', { name: t('machines.revoke.button') })).not.toBeInTheDocument();
  });

  it('keeps Revoke on this app’s own machine merged with its agent, and shows no AutoHUB parts on a standalone one', () => {
    const own = renderItem({ ...AGENT, hub: { ...HUB, merged: true, notes: [] } });
    expect(within(own).getByRole('button', { name: t('machines.revoke.button') })).toBeInTheDocument();
    expect(within(own).getByText(t('machines.hub.notesNone'))).toBeInTheDocument();
    cleanup();
    const standalone = renderItem({ ...LAPTOP, ceiling: 'sandbox' });
    expect(within(standalone).queryByText(t('machines.badge.fromHub'))).not.toBeInTheDocument();
    expect(within(standalone).queryByText(t('machines.hub.notesTitle'))).not.toBeInTheDocument();
  });
});
