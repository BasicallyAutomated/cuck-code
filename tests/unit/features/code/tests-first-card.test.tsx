/** The four states of the tests-first approval card (A5.10) at the desktop and the phone layout class. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { TestsFirstCard } from '../../../../src/features/code/views/tests-first/TestsFirstCard.tsx';
import {
  TestsFirstContext,
  type TestsFirstSource,
  type TestsFirstView,
} from '../../../../src/features/code/views/tests-first/source.ts';
import {
  createFakeLayoutController,
  createFakePlatform,
  createTestServices,
  TestProviders,
} from '../../shell/harness.tsx';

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
}

const waiting: TestsFirstView = {
  phase: 'awaiting_approval',
  tests: [{ path: 'tests/parse.test.ts', total: 3, failed: 2 }],
  changed: [],
  feedback: null,
};

const source = (over: Partial<TestsFirstSource> = {}): TestsFirstSource => ({
  get: () => Promise.resolve(waiting),
  answer: () => Promise.resolve({ ok: true }),
  ...over,
});

describe.each(LAYOUTS)('The tests-first card at %s width', (layout) => {
  const open = (s: TestsFirstSource): void => {
    mount(
      <TestsFirstContext value={s}>
        <TestsFirstCard sessionId="s1" />
      </TestsFirstContext>,
      layout,
    );
  };

  it('loading', () => {
    open(source({ get: never }));
    expect(screen.getByText(t('code.testsFirst.loading'))).toBeInTheDocument();
  });

  it('error, with a retry', async () => {
    const get = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(waiting);
    open(source({ get }));
    expect(await screen.findByText(t('code.testsFirst.errorTitle'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(await screen.findByText('tests/parse.test.ts')).toBeInTheDocument();
  });

  it('empty: the mode is off for the session', async () => {
    open(source({ get: () => Promise.resolve(null) }));
    expect(await screen.findByText(t('code.testsFirst.emptyTitle'))).toBeInTheDocument();
  });

  it('populated: the failing tests, and approve sends the person’s answer', async () => {
    const answer = vi.fn().mockResolvedValue({ ok: true });
    open(source({ answer }));
    expect(await screen.findByText('tests/parse.test.ts')).toBeInTheDocument();
    expect(screen.getByText(t('code.testsFirst.failing', { failed: 2, total: 3 }))).toBeInTheDocument();
    // Asking for changes and rejecting need words; approving does not.
    expect(screen.getByRole('button', { name: t('code.testsFirst.edit') })).toBeDisabled();
    expect(screen.getByRole('button', { name: t('code.testsFirst.reject') })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: t('code.testsFirst.approve') }));
    await waitFor(() => {
      expect(answer).toHaveBeenCalledWith('s1', { kind: 'approve' });
    });
  });

  it('populated: an approved test that changed says so and asks again', async () => {
    open(
      source({
        get: () => Promise.resolve({ ...waiting, phase: 'reapproval', changed: ['tests/parse.test.ts'] }),
      }),
    );
    expect(await screen.findByText(t('code.testsFirst.changedTitle'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('code.testsFirst.approve') })).toBeInTheDocument();
  });

  it('implementing: no buttons are offered', async () => {
    open(source({ get: () => Promise.resolve({ ...waiting, phase: 'implementing' }) }));
    expect(await screen.findByText(t('code.testsFirst.phase.implementing'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('code.testsFirst.approve') })).toBeNull();
  });
});
