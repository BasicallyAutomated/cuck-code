/**
 * The four states (loading, error, empty, populated) of the Together, Forks and Starters views (A5.7, A5.8, A5.13), at
 * the desktop and the phone layout class, against a scripted source; plus what the views must say (the receiver's
 * lowered mode, that a replay ran nothing).
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../src/copy/index.ts';
import { ForksSection } from '../../../src/features/code/views/forks/ForksSection.tsx';
import {
  WorkTogetherContext,
  type ForksView,
  type TogetherView,
  type WorkTogetherSource,
} from '../../../src/features/code/views/forks/source.ts';
import { TogetherSection } from '../../../src/features/code/views/forks/TogetherSection.tsx';
import {
  StartersContext,
  type GalleryStarter,
  type StartersSource,
} from '../../../src/features/code/views/starters/source.ts';
import { StartersView } from '../../../src/features/code/views/starters/StartersView.tsx';
import {
  createFakeLayoutController,
  createFakePlatform,
  createTestServices,
  TestProviders,
} from '../shell/harness.tsx';
import { createInProcessApiClient } from '../../../src/api/index.ts';

afterEach(cleanup);

const never = <T,>(): Promise<T> => new Promise<T>(() => undefined);
const LAYOUTS = ['expanded', 'compact'] as const;

function mount(node: ReactNode, layout: (typeof LAYOUTS)[number]) {
  const apiHandle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  const services = createTestServices({ api: apiHandle.client, apiHandle, platform: createFakePlatform() });
  render(
    <TestProviders services={services} layout={createFakeLayoutController(layout)}>
      {node}
    </TestProviders>,
  );
  return () => {
    apiHandle.dispose();
  };
}

const together: TogetherView = {
  people: [
    { userId: 'ann', name: 'Ann', file: null },
    { userId: 'bo', name: 'Bo', file: 'src/a.ts' },
  ],
  colleagues: [{ userId: 'bo', name: 'Bo' }],
  incoming: { id: 'o1', fromName: 'Bo', note: 'over to you', sessionMode: 'bypass', receiverMode: 'acceptEdits' },
};
const forksView: ForksView = {
  steps: [
    { turnId: 't1', turnLabel: 'Fix the parser', stepIndex: 2, tool: 'edit_file', effect: 'edit' },
    { turnId: 't1', turnLabel: 'Fix the parser', stepIndex: 3, tool: 'run_command', effect: 'execute' },
  ],
  forks: [{ sessionId: 'f1', title: 'Fix the parser (fork)', fromStepIndex: 2 }],
  replays: [
    {
      sessionId: 'r1',
      title: 'Fix the parser (replay)',
      modelName: 'Other model',
      matched: { exact: 3, sameTool: 1, unmatched: 0 },
    },
  ],
  models: [{ id: 'm2', name: 'Other model' }],
};

function source(over: Partial<WorkTogetherSource> = {}): WorkTogetherSource {
  return {
    together: () => Promise.resolve(together),
    offer: () => Promise.resolve({ ok: true }),
    accept: () => Promise.resolve({ ok: true, mode: 'acceptEdits' }),
    decline: () => Promise.resolve(),
    forks: () => Promise.resolve(forksView),
    fork: () => Promise.resolve({ ok: true, title: 'Fix the parser (fork)' }),
    replay: () =>
      Promise.resolve({
        modelName: 'Other model',
        matched: { exact: 3, sameTool: 1, unmatched: 0 },
        writesAnswered: 2,
        stopped: false,
      }),
    ...over,
  };
}

describe.each(LAYOUTS)('Working together at %s width', (layout) => {
  const open = (s: WorkTogetherSource) =>
    mount(
      <WorkTogetherContext value={s}>
        <TogetherSection sessionId="s1" />
      </WorkTogetherContext>,
      layout,
    );

  it('loading', () => {
    open(source({ together: never }));
    expect(screen.getByText(t('code.together.loading'))).toBeInTheDocument();
  });

  it('error, with a retry', async () => {
    const together = vi
      .fn()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue({ people: [], colleagues: [], incoming: null });
    open(source({ together }));
    expect(await screen.findByText(t('code.together.errorTitle'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(await screen.findAllByText(t('code.together.onlyYou'))).not.toHaveLength(0);
  });

  it('empty: only you', async () => {
    open(
      source({
        together: () =>
          Promise.resolve({ people: [{ userId: 'ann', name: 'Ann', file: null }], colleagues: [], incoming: null }),
      }),
    );
    expect(await screen.findByText(t('code.together.onlyYou'))).toBeInTheDocument();
  });

  it('populated: who is here, and the receiver sees the mode they would get', async () => {
    const accept = vi.fn().mockResolvedValue({ ok: true, mode: 'acceptEdits' });
    open(source({ accept }));
    expect(await screen.findAllByText('Bo')).not.toHaveLength(0);
    expect(screen.getByText(t('code.together.onFile', { file: 'src/a.ts' }))).toBeInTheDocument();
    expect(
      screen.getByText(
        t('code.together.lowered', { from: t('code.together.mode.bypass'), mode: t('code.together.mode.acceptEdits') }),
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: t('code.together.accept') }));
    await waitFor(() => {
      expect(accept).toHaveBeenCalledWith('o1');
    });
  });

  it('says why a handoff was refused', async () => {
    const offer = vi.fn().mockResolvedValue({ ok: false, reason: 'receiver_cannot_open' });
    open(source({ offer, together: () => Promise.resolve({ ...together, incoming: null }) }));
    fireEvent.click(await screen.findByRole('button', { name: t('code.together.offer') }));
    expect(
      await screen.findByText(
        t('code.together.offerFailed', { reason: t('code.together.refusal.receiver_cannot_open') }),
      ),
    ).toBeInTheDocument();
  });
});

describe.each(LAYOUTS)('Forks and replays at %s width', (layout) => {
  const open = (s: WorkTogetherSource) =>
    mount(
      <WorkTogetherContext value={s}>
        <ForksSection sessionId="s1" />
      </WorkTogetherContext>,
      layout,
    );

  it('loading', () => {
    open(source({ forks: never }));
    expect(screen.getByText(t('code.forks.loading'))).toBeInTheDocument();
  });

  it('error', async () => {
    open(source({ forks: () => Promise.reject(new Error('down')) }));
    expect(await screen.findByText(t('code.forks.errorTitle'))).toBeInTheDocument();
  });

  it('empty', async () => {
    open(source({ forks: () => Promise.resolve({ steps: [], forks: [], replays: [], models: [] }) }));
    expect(await screen.findByText(t('code.forks.emptyTitle'))).toBeInTheDocument();
  });

  it('lists the replays beside the forks', async () => {
    open(source());
    expect(await screen.findByText('Fix the parser (replay)')).toBeInTheDocument();
    expect(screen.getByText(t('code.forks.replaysTitle'))).toBeInTheDocument();
  });

  it('populated: forks from a step and replays, saying nothing was run', async () => {
    const fork = vi.fn().mockResolvedValue({ ok: true, title: 'Fix the parser (fork)' });
    open(source({ fork }));
    fireEvent.click(
      await screen.findByRole('button', { name: t('code.forks.forkLabel', { index: 2, turn: 'Fix the parser' }) }),
    );
    await waitFor(() => {
      expect(fork).toHaveBeenCalledWith('s1', 't1', 2);
    });
    expect(screen.getByText(t('code.forks.step', { index: 3, tool: 'run_command' }))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: t('code.forks.replayStart') }));
    expect(await screen.findByText(t('code.forks.writes', { count: 2 }))).toBeInTheDocument();
    expect(screen.getByText(t('code.forks.result', { exact: 3, sameTool: 1, unmatched: 0 }))).toBeInTheDocument();
  });
});

const starters: readonly GalleryStarter[] = [
  { id: 'a', level: 'org', kind: 'project', title: 'Acme API', description: 'The API', fileCount: 4 },
  { id: 'b', level: 'hub', kind: 'automation', title: 'Nightly', description: 'Runs nightly', fileCount: 1 },
];

describe.each(LAYOUTS)('Starters at %s width', (layout) => {
  const open = (s: StartersSource) =>
    mount(
      <StartersContext value={s}>
        <StartersView />
      </StartersContext>,
      layout,
    );
  const src = (over: Partial<StartersSource> = {}): StartersSource => ({
    gallery: () => Promise.resolve(starters),
    start: () => Promise.resolve({ ok: true, projectId: 'p', files: 5 }),
    ...over,
  });

  it('loading', () => {
    open(src({ gallery: never }));
    expect(screen.getByText(t('code.starters.loading'))).toBeInTheDocument();
  });

  it('error', async () => {
    open(src({ gallery: () => Promise.reject(new Error('down')) }));
    expect(await screen.findByText(t('code.starters.errorTitle'))).toBeInTheDocument();
  });

  it('empty', async () => {
    open(src({ gallery: () => Promise.resolve([]) }));
    expect(await screen.findByText(t('code.starters.emptyTitle'))).toBeInTheDocument();
  });

  it('populated: lists the starters and starts a project from a project starter only', async () => {
    const start = vi.fn().mockResolvedValue({ ok: true, projectId: 'p', files: 5 });
    open(src({ start }));
    expect(await screen.findByText('Acme API')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Start a project|Empezar|Começar/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: t('code.starters.useLabel', { title: 'Acme API' }) }));
    await waitFor(() => {
      expect(start).toHaveBeenCalledWith('a', 'Acme API');
    });
  });

  it('asks the source for the chosen level', async () => {
    const gallery = vi.fn().mockResolvedValue(starters);
    open(src({ gallery }));
    await screen.findByText('Acme API');
    fireEvent.click(screen.getByRole('button', { name: t('code.starters.levels.hub') }));
    await waitFor(() => {
      expect(gallery).toHaveBeenLastCalledWith({ level: 'hub', kind: undefined, search: '' });
    });
  });
});
