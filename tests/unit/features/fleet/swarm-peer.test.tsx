/**
 * The Machines page marks a machine that is another copy of the app on the LAN swarm (L.23): its row in plain text,
 * its details with whose it is and where it serves. A machine that is not a linked instance, or a swarm that cannot be
 * read, marks nothing.
 */
import { brand } from '#brand';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { FleetMachine, SwarmStatus } from '../../../../src/api/contract/index.ts';
import type { ApiClient } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { FleetPart } from '../../../../src/features/fleet/detail/FleetPart.tsx';
import { MachineList } from '../../../../src/features/fleet/list/MachineList.tsx';
import { mergeMachines } from '../../../../src/features/fleet/list/merge.ts';
import { HUB_MACHINE } from '../../../../src/mocks/fleet.mock.ts';
import { BUSY_SWARM } from '../../../../src/mocks/swarm.mock.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const STUDIO: FleetMachine = { ...HUB_MACHINE, id: 'm_studio0000000000000', label: 'Studio box', isHub: false };

const SINCE = '2026-01-01T00:00:00.000Z';

/** The list's rows for fleet entries alone (a swarm peer has no paired-machine entry). */
const rowsOf = (machines: readonly FleetMachine[]) =>
  mergeMachines(undefined, { machines, queue: [], historySince: SINCE, generatedAt: SINCE });

function services(swarm: SwarmStatus | null) {
  const api = new Proxy({} as ApiClient, {
    get: (_target, property) => {
      if (property === 'subscribe') return () => () => undefined;
      if (property === 'getSwarm')
        return () => (swarm === null ? Promise.reject(new Error('not local')) : Promise.resolve(swarm));
      return () => Promise.reject(new Error('not in this test'));
    },
  });
  return createTestServices({ api });
}

describe('swarm peers on the Machines page', () => {
  it('says in its details that a linked machine is another copy of the app, and where it serves', async () => {
    render(
      <TestProviders services={services(BUSY_SWARM)}>
        <FleetPart machine={STUDIO} historySince="2026-01-01T00:00:00.000Z" />
      </TestProviders>,
    );
    expect(
      await screen.findByText(
        `Another copy of ${brand.app.name} on your network: Studio box, at https://10.10.1.40:47802. Its own ceiling for this app decides what runs there.`,
      ),
    ).toBeTruthy();
  });

  it('marks its row in plain text; other machines and an unreadable swarm mark nothing', async () => {
    const { unmount } = render(
      <TestProviders services={services(BUSY_SWARM)}>
        <MachineList rows={rowsOf([STUDIO, HUB_MACHINE])} selectedId={null} onOpen={() => undefined} />
      </TestProviders>,
    );
    expect(await screen.findAllByText(String(t('fleet.swarm.tag')))).toHaveLength(1);
    // Another copy of the app is not a worker of this one: no "On your network" route badge beside its tag.
    expect(screen.queryByText(String(t('fleet.route.badge.direct')))).toBeNull();
    unmount();
    render(
      <TestProviders services={services(null)}>
        <MachineList rows={rowsOf([STUDIO])} selectedId={null} onOpen={() => undefined} />
      </TestProviders>,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText(String(t('fleet.swarm.tag')))).toBeNull();
    // The control: the same machine, not a linked peer, does show how it is connected.
    expect(screen.getByText(String(t('fleet.route.badge.direct')))).toBeTruthy();
  });
});
