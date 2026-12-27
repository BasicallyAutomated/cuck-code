/**
 * Settings › Workers › Instances on this network (L.23), over the mock backend: the instances on this network (one
 * used, one only seen), the peer allowed here at its ceiling, a code made to show, a code typed to use an instance,
 * and the peer's ceiling raised to Direct. Alone on the network, it says so. Working together (L.23 part 1): the
 * connected instances' open work taken and done here, work posted, and the other rooms' latest posts.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { SwarmSection } from '../../../src/app/code/local/SwarmSection.tsx';
import { t } from '../../../src/copy/index.ts';
import { MOCK_SWARM_CODE, MOCK_SWARM_PAIRING_CODE } from '../../../src/mocks/swarm.mock.ts';
import type { MockScenario } from '../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function show(scenario: MockScenario = { global: 'populated', endpoints: {} }) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  handles.push(handle);
  render(
    <TestProviders services={createTestServices({ api: handle.client, apiHandle: handle })}>
      <SwarmSection />
    </TestProviders>,
  );
}

describe('Settings › Workers › Instances on this network', () => {
  it('lists the instances here, the one in use and the peer at its ceiling; a code is made to show', async () => {
    show();
    expect(await screen.findByText(t('localMode.swarm.using', { name: 'Studio box' }))).toBeInTheDocument();
    expect(screen.getByText(t('localMode.swarm.linkOnline'))).toBeInTheDocument();
    expect(screen.getByLabelText(t('localMode.swarm.joinLabel', { name: 'Kitchen PC' }))).toBeInTheDocument();
    expect(screen.getByText(t('localMode.swarm.ceilingHint.sandbox'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('localMode.swarm.makeCode') }));
    expect(await screen.findByDisplayValue(MOCK_SWARM_PAIRING_CODE.code)).toBeInTheDocument();
  });

  it('uses an instance with the code it showed', async () => {
    show();
    const field = await screen.findByLabelText(t('localMode.swarm.joinLabel', { name: 'Kitchen PC' }));
    await userEvent.type(field, MOCK_SWARM_CODE);
    await userEvent.click(screen.getByRole('button', { name: t('localMode.swarm.join') }));
    expect(await screen.findByText(t('localMode.swarm.using', { name: 'Kitchen PC' }))).toBeInTheDocument();
  });

  it('raises a peer to Direct control', async () => {
    show();
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: t('localMode.swarm.peerLabel', { name: 'Desktop' }) }),
      'direct',
    );
    await waitFor(() => {
      expect(screen.getByText(t('localMode.swarm.ceilingHint.direct'))).toBeInTheDocument();
    });
  });

  it('alone on the network, it says so', async () => {
    show({ global: null, endpoints: { getSwarm: { variant: 'empty' } } });
    expect(await screen.findByText(t('localMode.swarm.alone'))).toBeInTheDocument();
  });

  it('works together: the connected instances’ work, taken and done here, and the other rooms’ posts', async () => {
    show();
    expect(await screen.findByText(t('localMode.swarm.together.title'))).toBeInTheDocument();
    expect(await screen.findByText('Run the installer test on Windows')).toBeInTheDocument();
    expect(await screen.findByText('The GPU is free after 6 pm.', { exact: false })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('localMode.swarm.together.take') }));
    await userEvent.click(await screen.findByRole('button', { name: t('localMode.swarm.together.done') }));
    await waitFor(() => {
      expect(screen.queryByText('Run the installer test on Windows')).not.toBeInTheDocument();
    });
    await userEvent.type(screen.getByLabelText(t('localMode.swarm.together.workLabel')), 'Tag the release');
    await userEvent.click(screen.getByRole('button', { name: t('localMode.swarm.together.post') }));
    expect(await screen.findByText('Tag the release')).toBeInTheDocument();
  });
});
