/**
 * An AutoHUB agent's relay slots in its details (2026-12-02: buildbox has 48 threads and was held to 16 commands at
 * once): where the hub takes the setting (`hub.relaySlots`), the person who manages the machine picks how many
 * commands may go through AutoHUB to it at once, sent as `PATCH /v1/machines/:id { relaySlots }`; a hub that does not
 * take it, or a person who only uses the machine, shows none.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MachineEntry } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { MachineAccess } from '../../../../src/features/fleet/machines/MachineAccess.tsx';
import { STUDIO_AGENT } from '../../../../src/mocks/machines.mock.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];

afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderAccess(machine: MachineEntry) {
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
        <MachineAccess machine={machine} />
      </section>
    </TestProviders>,
  );
  return { region: screen.getByRole('region', { name: 'machine' }), api: apiHandle.client };
}

const hub = (relaySlots?: number): MachineEntry => {
  const { relaySlots: _none, ...rest } = STUDIO_AGENT.hub ?? {
    agentId: 'a',
    merged: false,
    maxLevel: 'full',
    routes: [],
    notes: [],
  };
  return { ...STUDIO_AGENT, canManage: true, hub: { ...rest, ...(relaySlots === undefined ? {} : { relaySlots }) } };
};

describe('an AutoHUB agent’s relay slots', () => {
  it('shows its slots and sends a new count', async () => {
    const { region, api } = renderAccess(hub(16));
    const update = vi.spyOn(api, 'updateMachine');
    const select = within(region).getByLabelText(t('machines.relaySlots.label'));
    expect(select).toHaveValue('16');
    await userEvent.selectOptions(select, '48');
    expect(update).toHaveBeenCalledWith(STUDIO_AGENT.id, { relaySlots: 48 });
  });

  it('a current count that is not a preset is kept among the choices', () => {
    const { region } = renderAccess(hub(12));
    expect(within(region).getByLabelText(t('machines.relaySlots.label'))).toHaveValue('12');
  });

  it('shows none where the hub does not take the setting, or to a person who does not manage the machine', () => {
    const { region } = renderAccess(hub());
    expect(within(region).queryByLabelText(t('machines.relaySlots.label'))).not.toBeInTheDocument();
    cleanup();
    const other = renderAccess({ ...hub(16), canManage: false });
    expect(within(other.region).queryByLabelText(t('machines.relaySlots.label'))).not.toBeInTheDocument();
  });
});
