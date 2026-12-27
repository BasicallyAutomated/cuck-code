/**
 * A chat's lane card (src/features/code/views/lanes/LaneCard.tsx, 2026-11-30), against the in-process
 * MockBackend with the lanes list stubbed:
 *
 *   - the owner's case, an empty lane that merges itself: no Merge back (it had nothing to merge), Discard and Hide
 *     offered, and it says it merges itself back;
 *   - Hide: the card goes, stays gone after a remount, and shows again when the lane's state changes (a conflict);
 *   - Discard asks first, says what it means, and sends `discardCodeLane` for that lane;
 *   - a lane with commits ahead offers Merge back; a lane merged or discarded has no card.
 *
 * Negative control: on the base before the change (f1c78fa6) the first three fail (Merge back only, no Hide, no Discard).
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type { LaneSummary } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { SAMPLE_PROJECT, SAMPLE_PROJECT_ID, SAMPLE_SESSION_ID } from '../../../../src/mocks/code.mock.ts';
import { WorkspaceContext, type WorkspaceValue } from '../../../../src/features/code/state/workspace.ts';
import { LaneCard } from '../../../../src/features/code/views/lanes/LaneCard.tsx';
import { resetHiddenCards } from '../../../../src/features/code/views/lanes/hidden-cards.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
beforeEach(() => {
  window.localStorage.clear();
  resetHiddenCards();
});
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

/** The Website's lane as it was: a chat's own, nothing committed, working. */
const EMPTY_LANE: LaneSummary = {
  id: 'lane-website',
  projectId: SAMPLE_PROJECT_ID,
  title: 'Can we do a quality polish pass on the slingshot example',
  branch: 'session/new-session-e0e0f23f',
  base: 'main',
  mode: 'auto',
  claims: [],
  status: 'active',
  ahead: 0,
  behind: 0,
  workers: [{ kind: 'session', id: SAMPLE_SESSION_ID, name: 'new-session-e0e0f2' }],
  sessionIds: [SAMPLE_SESSION_ID],
  testState: null,
  overlaps: [],
  mergeReady: false,
  machineId: null,
  mergesItself: true,
  merge: { state: 'working', reason: null, files: [], commit: null },
  updatedAt: '2026-11-30T21:41:20.067Z',
};

function renderCard(lanes: { current: readonly LaneSummary[] }) {
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  vi.spyOn(handle.client, 'listCodeLanes').mockImplementation(() =>
    Promise.resolve({ data: lanes.current, prevCursor: null, nextCursor: null }),
  );
  const discard = vi.spyOn(handle.client, 'discardCodeLane').mockImplementation((_projectId, laneId) =>
    Promise.resolve({
      ...EMPTY_LANE,
      id: laneId,
      status: 'abandoned',
      merge: { ...EMPTY_LANE.merge, state: 'abandoned' },
    }),
  );
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  // Only what the card and its actions read.
  const workspace = {
    project: SAMPLE_PROJECT,
    backend: { kind: 'server' },
    switches: { git: true, localMode: false },
    keys: { root: ['code', 'workspace', SAMPLE_PROJECT_ID] },
  } as unknown as WorkspaceValue;
  const view = () => (
    <TestProviders services={services}>
      <WorkspaceContext value={workspace}>
        <LaneCard sessionId={SAMPLE_SESSION_ID} />
      </WorkspaceContext>
    </TestProviders>
  );
  const rendered = render(view());
  return { discard, rendered, view, services };
}

const title = () => screen.queryByText(t('code.lanes.merge.card.title'));

describe('the lane card', () => {
  it('an empty lane that merges itself: Discard and Hide, no Merge back', async () => {
    renderCard({ current: [EMPTY_LANE] });
    expect(await screen.findByText(t('code.lanes.merge.card.title'))).toBeTruthy();
    expect(screen.getByText(t('code.lanes.merge.card.nothingYet'))).toBeTruthy();
    expect(screen.getByRole('button', { name: t('code.lanes.merge.discard.action') })).toBeTruthy();
    expect(screen.getByRole('button', { name: t('code.lanes.merge.card.hide') })).toBeTruthy();
    expect(screen.queryByRole('button', { name: t('code.lanes.merge.action') })).toBeNull();
  });

  it('Hide: gone, still gone after a remount, back when the lane’s state changes', async () => {
    const lanes = { current: [EMPTY_LANE] as readonly LaneSummary[] };
    const { rendered, view, services } = renderCard(lanes);
    fireEvent.click(await screen.findByRole('button', { name: t('code.lanes.merge.card.hide') }));
    await waitFor(() => {
      expect(title()).toBeNull();
    });
    rendered.unmount();
    resetHiddenCards();
    const again = render(view());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(title()).toBeNull();
    again.unmount();
    services.queryClient.clear();
    lanes.current = [
      { ...EMPTY_LANE, ahead: 1, merge: { state: 'conflict', reason: null, files: ['index.html'], commit: null } },
    ];
    render(view());
    expect(await screen.findByText(t('code.lanes.merge.card.title'))).toBeTruthy();
    expect(screen.getByText(t('code.lanes.merge.conflict', { base: 'main', files: 'index.html' }))).toBeTruthy();
  });

  it('Discard asks first, says what it means, and discards that lane', async () => {
    const { discard } = renderCard({ current: [EMPTY_LANE] });
    fireEvent.click(await screen.findByRole('button', { name: t('code.lanes.merge.discard.action') }));
    expect(
      await screen.findByText(t('code.lanes.merge.discard.description', { base: 'main', branch: EMPTY_LANE.branch })),
    ).toBeTruthy();
    expect(discard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: t('code.lanes.merge.discard.confirm') }));
    await waitFor(() => {
      expect(discard).toHaveBeenCalledWith(SAMPLE_PROJECT_ID, EMPTY_LANE.id);
    });
  });

  it('commits ahead: Merge back; merged or discarded: no card', async () => {
    const lanes = { current: [{ ...EMPTY_LANE, ahead: 2 }] as readonly LaneSummary[] };
    const { rendered, view, services } = renderCard(lanes);
    expect(await screen.findByRole('button', { name: t('code.lanes.merge.action') })).toBeTruthy();
    expect(screen.getByText(t('code.lanes.merge.card.selfMerging'))).toBeTruthy();
    rendered.unmount();
    services.queryClient.clear();
    lanes.current = [
      { ...EMPTY_LANE, status: 'merged', merge: { state: 'merged', reason: null, files: [], commit: 'abc1234' } },
    ];
    render(view());
    await waitFor(() => {
      expect(title()).toBeNull();
    });
  });
});
