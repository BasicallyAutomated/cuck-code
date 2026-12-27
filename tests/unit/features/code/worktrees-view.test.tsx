/**
 * The Working trees panel (devices D8) against the in-process mock backend (src/mocks/worktrees.mock.ts): its four
 * states; the canonical repository drawn apart with no Wipe; a tree whose wipe is queued for an offline device says so
 * and offers no Wipe; a tree holding work asks save-or-discard BEFORE anything is sent (never a plain confirm), and the
 * wipe goes with the chosen mode; "Wipe all other trees" asks the same question when any tree holds work.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { WorktreesList } from '../../../../src/features/code/views/worktrees/WorktreesView.tsx';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { PROJECT_WORKTREES, TREE_LAPTOP, TREE_WORKSTATION } from '../../../../src/mocks/worktrees.mock.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

/** The client, with every wipe call recorded (method and arguments). */
function recording(client: ApiClient, calls: { method: string; args: unknown[] }[]): ApiClient {
  return new Proxy(client, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      if (typeof value !== 'function') return value;
      const fn = value as (...args: unknown[]) => unknown;
      if (typeof property === 'string' && property.startsWith('wipe'))
        return (...args: unknown[]) => {
          calls.push({ method: property, args });
          return fn.apply(target, args);
        };
      return fn.bind(target);
    },
  });
}

function renderWith(scenario: MockScenario) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  handles.push(handle);
  const calls: { method: string; args: unknown[] }[] = [];
  const api = recording(handle.client, calls);
  render(
    <TestProviders services={createTestServices({ api, apiHandle: { ...handle, client: api } })}>
      <WorktreesList projectId={SAMPLE_PROJECT_ID} />
    </TestProviders>,
  );
  return { calls };
}

const region = () => screen.findByRole('region', { name: t('worktrees.regionLabel') });
const treeCard = async (branch: string): Promise<HTMLElement> => {
  const line = await screen.findByText(branch);
  const item = line.closest('li');
  if (item === null) throw new Error(`no card for ${branch}`);
  return item;
};

describe('the Working trees panel', () => {
  it('loading: a busy region, no tree yet', async () => {
    renderWith({ global: null, endpoints: { listProjectWorktrees: { variant: 'loading' } } });
    expect((await region()).getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByText(TREE_WORKSTATION.branch)).toBeNull();
  });

  it('error: says the trees could not load', async () => {
    renderWith({ global: null, endpoints: { listProjectWorktrees: { variant: 'error' } } });
    expect(await screen.findByText(t('worktrees.errorTitle'))).toBeTruthy();
  });

  it('empty: the canonical repository still shows, and says there are no trees', async () => {
    renderWith({ global: null, endpoints: { listProjectWorktrees: { variant: 'empty' } } });
    expect(await screen.findByText(t('worktrees.empty.title'))).toBeTruthy();
    expect(screen.getByText(PROJECT_WORKTREES.canonical.path)).toBeTruthy();
    expect(screen.queryByRole('button', { name: t('worktrees.wipeAll.button') })).toBeNull();
  });

  it('populated: the canonical repository has no Wipe; a queued wipe says so and offers none', async () => {
    renderWith({ global: 'populated', endpoints: {} });
    const canonical = await screen.findByRole('region', { name: t('worktrees.canonical.title') });
    expect(within(canonical).getByText(t('worktrees.canonical.badge'))).toBeTruthy();
    expect(within(canonical).queryByRole('button')).toBeNull();

    const laptop = await treeCard(TREE_LAPTOP.branch);
    expect(within(laptop).getByText(t('worktrees.status.wipe_queued'))).toBeTruthy();
    expect(within(laptop).getByText(t('worktrees.statusHint.wipe_queued'))).toBeTruthy();
    expect(within(laptop).getByText(t('worktrees.device.offline'))).toBeTruthy();
    expect(within(laptop).getByText(t('worktrees.inputs.missing', { paths: 'fixtures/large' }))).toBeTruthy();
    expect(within(laptop).queryByRole('button', { name: t('worktrees.wipe.button') })).toBeNull();

    const hub = await treeCard('lane/add-rounding');
    expect(within(hub).getByText(t('worktrees.device.hub'))).toBeTruthy();
  });

  it('a tree holding work asks save or discard before anything is sent, then wipes with the choice', async () => {
    const user = userEvent.setup();
    const { calls } = renderWith({ global: 'populated', endpoints: {} });
    const workstation = await treeCard(TREE_WORKSTATION.branch);
    expect(within(workstation).getByText(new RegExp(t('worktrees.counts.dirty', { count: '3' })))).toBeTruthy();
    await user.click(within(workstation).getByRole('button', { name: t('worktrees.wipe.button') }));

    const dialog = await screen.findByRole('dialog', { name: t('worktrees.choice.title') });
    expect(screen.queryByText(t('worktrees.wipe.title'))).toBeNull();
    expect(calls).toEqual([]);
    expect(within(dialog).getByRole('radio', { name: new RegExp(t('worktrees.choice.save')) })).toBeTruthy();
    await user.click(within(dialog).getByRole('radio', { name: new RegExp(t('worktrees.choice.discard')) }));
    await user.click(within(dialog).getByRole('button', { name: t('worktrees.choice.submit') }));
    await waitFor(() => {
      expect(calls).toEqual([
        { method: 'wipeWorktree', args: [SAMPLE_PROJECT_ID, TREE_WORKSTATION.id, { mode: 'discard' }] },
      ]);
    });
  });

  it('wipe all other trees asks save or discard when a tree holds work, then wipes the project’s trees', async () => {
    const user = userEvent.setup();
    const { calls } = renderWith({ global: 'populated', endpoints: {} });
    await user.click(await screen.findByRole('button', { name: t('worktrees.wipeAll.button') }));
    const dialog = await screen.findByRole('dialog', { name: t('worktrees.choice.titleMany') });
    expect(calls).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: t('worktrees.choice.submit') }));
    await waitFor(() => {
      expect(calls).toEqual([{ method: 'wipeProjectWorktrees', args: [SAMPLE_PROJECT_ID, { mode: 'save' }] }]);
    });
  });
});
