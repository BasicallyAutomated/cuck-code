/**
 * A device's working trees in the fleet machine view (devices D8), against the in-process mock backend: its trees
 * with their project, the trees of projects the person cannot open only counted, and "Wipe all on this device" asking
 * save-or-discard first when a tree holds work (nothing sent until the choice), then wiping the device's trees.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { DeviceTrees } from '../../../../src/features/fleet/machines/DeviceTrees.tsx';
import { TREE_WORKSTATION, WORKSTATION_WORKTREES } from '../../../../src/mocks/worktrees.mock.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderDevice(variant: 'populated' | 'empty') {
  const handle = createInProcessApiClient({
    scenario: { global: null, endpoints: { listDeviceWorktrees: { variant } } },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  const calls: { method: string; args: unknown[] }[] = [];
  const api = new Proxy(handle.client, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      if (typeof value !== 'function') return value;
      const fn = value as (...args: unknown[]) => unknown;
      if (property === 'wipeDeviceWorktrees')
        return (...args: unknown[]) => {
          calls.push({ method: property, args });
          return fn.apply(target, args);
        };
      return fn.bind(target);
    },
  });
  render(
    <TestProviders services={createTestServices({ api, apiHandle: { ...handle, client: api } })}>
      <DeviceTrees machineId={WORKSTATION_WORKTREES.machineId} deviceName={WORKSTATION_WORKTREES.name} />
    </TestProviders>,
  );
  return { calls };
}

describe('a device’s working trees', () => {
  it('lists its trees with their project, counts the hidden ones, and wipes all after the save-or-discard choice', async () => {
    const user = userEvent.setup();
    const { calls } = renderDevice('populated');
    expect(await screen.findByText(TREE_WORKSTATION.branch)).toBeTruthy();
    expect(screen.getByText(t('worktrees.devicePanel.project', { project: TREE_WORKSTATION.projectId }))).toBeTruthy();
    expect(screen.getByText(t('worktrees.devicePanel.hidden', { count: '1' }))).toBeTruthy();

    await user.click(screen.getByRole('button', { name: t('worktrees.devicePanel.wipeAll') }));
    const dialog = await screen.findByRole('dialog', { name: t('worktrees.choice.titleMany') });
    expect(calls).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: t('worktrees.choice.submit') }));
    await waitFor(() => {
      expect(calls).toEqual([
        { method: 'wipeDeviceWorktrees', args: [WORKSTATION_WORKTREES.machineId, { mode: 'save' }] },
      ]);
    });
  });

  it('empty: says the device holds no trees and offers no wipe', async () => {
    renderDevice('empty');
    expect(await screen.findByText(t('worktrees.devicePanel.empty'))).toBeTruthy();
    expect(screen.queryByRole('button', { name: t('worktrees.devicePanel.wipeAll') })).toBeNull();
  });
});
