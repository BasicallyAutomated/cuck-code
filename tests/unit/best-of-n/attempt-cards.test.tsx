/**
 * The Best-of-N attempt cards (A5.9): each attempt shows its approach, status (as a label), the verifier's word with
 * its reasons, its spend and the recommended mark; only a passing attempt offers Pick, and picking calls back with
 * that attempt; a picked run shows when the others are cleaned; at the desktop and the phone layout class.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BestOfNRunCard } from '../../../src/api/contract/best-of-n.ts';
import { t } from '../../../src/copy/index.ts';
import { AttemptCards } from '../../../src/features/code/views/best-of-n/AttemptCards.tsx';
import {
  createFakeLayoutController,
  createFakePlatform,
  createTestServices,
  TestProviders,
} from '../shell/harness.tsx';
import { createInProcessApiClient } from '../../../src/api/index.ts';

afterEach(cleanup);

const run: BestOfNRunCard = {
  id: 'r1',
  taskTitle: 'Fix the parser',
  reason: 'hard',
  status: 'awaiting_pick',
  capUsd: 10,
  spentUsd: 1.5,
  pickedAttemptId: null,
  cleanupAt: null,
  attempts: [
    {
      id: 'a1',
      label: 'quick',
      model: null,
      branch: 'best-of-n/r1/1',
      status: 'failed',
      spentUsd: 0.2,
      verdict: 'failed',
      reasons: ['wrong answer: a hack'],
      recommended: false,
    },
    {
      id: 'a2',
      label: 'careful',
      model: 'big-model',
      branch: 'best-of-n/r1/2',
      status: 'passed',
      spentUsd: 0.9,
      verdict: 'passed',
      reasons: [],
      recommended: false,
    },
    {
      id: 'a3',
      label: 'lean',
      model: null,
      branch: 'best-of-n/r1/3',
      status: 'passed',
      spentUsd: 0.4,
      verdict: 'passed',
      reasons: [],
      recommended: true,
    },
  ],
};

function mount(node: React.ReactNode, layout: 'expanded' | 'compact') {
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

describe.each(['expanded', 'compact'] as const)('the attempt cards at %s', (layout) => {
  it('shows each attempt, the verifier, the spend and the recommended one', () => {
    const dispose = mount(<AttemptCards run={run} onPick={() => undefined} />, layout);
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText(t('bestOfN.status.failed'))).toBeTruthy();
    expect(screen.getByText('wrong answer: a hack')).toBeTruthy();
    expect(screen.getByText(t('bestOfN.verdict.failed'))).toBeTruthy();
    expect(screen.getAllByText(t('bestOfN.recommended'))).toHaveLength(1);
    expect(screen.getByText(t('bestOfN.model', { model: 'big-model' }))).toBeTruthy();
    expect(screen.getByText(t('bestOfN.spent', { amount: '$0.90' }))).toBeTruthy();
    expect(screen.getByText(t('bestOfN.summary', { count: '3', spent: '$1.50', cap: '$10.00' }))).toBeTruthy();
    dispose();
  });

  it('offers Pick only on an attempt the verifier agreed with, and picks that one', async () => {
    const onPick = vi.fn();
    const dispose = mount(<AttemptCards run={run} onPick={onPick} />, layout);
    expect(screen.getAllByRole('button')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: t('bestOfN.pickLabel', { name: 'quick' }) })).toBeNull();
    expect(screen.getByText(t('bestOfN.onlyVerified'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t('bestOfN.pickLabel', { name: 'lean' }) }));
    await waitFor(() => {
      expect(onPick).toHaveBeenCalledWith('a3');
    });
    expect(onPick).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('shows no Pick without a handler or after a pick, and says when the others are cleaned', () => {
    const dispose = mount(
      <AttemptCards
        run={{ ...run, status: 'picked', pickedAttemptId: 'a3', cleanupAt: '2026-11-18T10:00:00.000Z' }}
        onPick={() => undefined}
      />,
      layout,
    );
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByText(/2026|18/)).toBeTruthy();
    dispose();
    cleanup();
    const second = mount(<AttemptCards run={run} />, layout);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    second();
  });
});
