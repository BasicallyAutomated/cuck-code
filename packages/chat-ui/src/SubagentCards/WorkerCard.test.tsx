/**
 * Parent by request on the crew cards (A5.63): a worker's card says its model and the words it was asked by (only when
 * they differ), its round, its tokens beside its cost, and the escalation that handed it the task with the parent's
 * reason; a routed subagent's card says none of it. The crew bar ends with the savings line, a floor when a worker
 * call had no price, and the phone's sheet starts with it.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { formatCount } from '@cuckcode/ui/internal/Chat/format.ts';
import type { SubagentWorker, WorkerSpendSummary } from '../types.ts';
import type { CrewMemberView, CrewSnapshot } from '../adapters/session.ts';
import { crewRows } from '../CrewTree/crewTree.ts';
import { CrewBar } from '../CrewBar/CrewBar.tsx';
import { CrewPanel } from '../CrewPanel/CrewPanel.tsx';
import { formatUsd } from '../CrewBar/format.ts';
import { SubagentCard } from './SubagentCard.tsx';
import { workerSpendLine } from './worker.ts';

afterEach(cleanup);

const QWEN: SubagentWorker = {
  namedModelId: 'qwen3p8-coder',
  displayName: 'Qwen 3.8 Coder',
  asked: 'qwen 3.8',
  rounds: 2,
  escalation: null,
  tokens: { input: 27_600, output: 4_500 },
};

const member = (patch: Partial<CrewMemberView>): CrewMemberView => ({
  subagentId: 's1',
  parentId: null,
  role: 'coder',
  title: 'Parse ISO dates',
  mode: 'acceptEdits',
  modelId: 'qwen3p8-coder',
  modelReason: 'Qwen 3.8 Coder (asked as "qwen 3.8"): named by the parent',
  status: 'done',
  costUsd: 0.009,
  ...patch,
});

function draw(view: CrewMemberView): HTMLElement {
  const [row] = crewRows([view]);
  if (row === undefined) throw new Error('no row');
  const { container } = render(<SubagentCard row={row} onAction={() => undefined} onOpen={() => undefined} />);
  const card = container.querySelector<HTMLElement>('[data-ui="subagent-card"]');
  if (card === null) throw new Error('no card');
  return card;
}

describe('a worker card (parent by request)', () => {
  it('names its model and the words it was asked by, its round, and its tokens beside its cost', () => {
    const card = draw(member({ worker: QWEN }));
    const line = card.querySelector('[data-ui="subagent-worker"]');
    expect(line).toHaveTextContent(
      t('ui.chat.crew.card.worker.namedAsked', { model: 'Qwen 3.8 Coder', asked: 'qwen 3.8' }),
    );
    // The server's reason says the same thing in other words: not repeated.
    expect(within(card).queryByText(/named by the parent/u)).toBeNull();
    const facts = within(card).getByText(new RegExp(t('ui.chat.crew.card.worker.round', { round: '2' }), 'u'));
    const spent = t('ui.chat.crew.spent', { amount: formatUsd(0.009) });
    const tokens = t('ui.chat.crew.card.worker.tokens', {
      input: formatCount(27_600),
      output: formatCount(4_500),
    });
    expect(facts.textContent).toContain(`${spent} ${t('ui.chat.crew.separator')} ${tokens}`);
    expect(card.querySelector('[data-ui="subagent-escalation"]')).toBeNull();
  });

  it('leaves the words asked out when they are the model it names', () => {
    const card = draw(member({ worker: { ...QWEN, asked: '  QWEN 3.8 coder ' } }));
    // Exactly the named line: "Worker on Qwen 3.8 Coder" is also the start of the asked-as line.
    expect(card.querySelector('[data-ui="subagent-worker"]')?.textContent).toBe(
      t('ui.chat.crew.card.worker.named', { model: 'Qwen 3.8 Coder' }),
    );
    // By its id too.
    cleanup();
    const byId = draw(member({ worker: { ...QWEN, asked: 'qwen3p8-coder' } }));
    expect(byId.querySelector('[data-ui="subagent-worker"]')?.textContent).toBe(
      t('ui.chat.crew.card.worker.named', { model: 'Qwen 3.8 Coder' }),
    );
  });

  it('says whom it took the task over from, and the parent’s reason, as text', () => {
    const reason = 'It failed the time-zone tests twice <b>really</b>';
    const card = draw(
      member({
        modelId: 'claude-sonnet-5',
        worker: {
          ...QWEN,
          namedModelId: 'claude-sonnet-5',
          displayName: 'Claude Sonnet 5',
          asked: 'claude-sonnet-5',
          rounds: 1,
          escalation: {
            fromSubagentId: 's0',
            fromModelId: 'qwen3p8-coder',
            fromTier: 'fast',
            toModelId: 'claude-sonnet-5',
            toTier: 'strong',
            reason,
            frontierEntry: null,
          },
        },
      }),
    );
    expect(card.querySelector('[data-ui="subagent-escalation"]')).toHaveTextContent(
      t('ui.chat.crew.card.worker.escalation', { from: 'qwen3p8-coder', reason }),
    );
    expect(card.querySelector('b')).toBeNull();
  });

  it('an escalation by tier only: the tier it went to and the model its calls ran on', () => {
    const card = draw(
      member({
        modelId: 'mock-strong',
        worker: {
          namedModelId: null,
          displayName: null,
          asked: null,
          rounds: 1,
          tokens: { input: 0, output: 0 },
          escalation: {
            fromSubagentId: 's0',
            fromModelId: null,
            fromTier: null,
            toModelId: null,
            toTier: 'strong',
            reason: 'out of its depth',
            frontierEntry: null,
          },
        },
      }),
    );
    const tier = t('ui.chat.crew.card.worker.escalatedTier', { tier: t('ui.chat.crew.card.worker.tier.strong') });
    expect(card.querySelector('[data-ui="subagent-worker"]')).toHaveTextContent(
      `${tier} ${t('ui.chat.crew.separator')} ${t('ui.chat.crew.card.model', { model: 'mock-strong' })}`,
    );
    expect(card.querySelector('[data-ui="subagent-escalation"]')).toHaveTextContent(
      t('ui.chat.crew.card.worker.escalationUnknown', { reason: 'out of its depth' }),
    );
  });

  it('a routed subagent (the control): the model and why, no round, tokens or escalation', () => {
    const card = draw(member({ worker: null, modelReason: 'standard: feature' }));
    expect(card).toHaveTextContent(
      t('ui.chat.crew.card.modelWhy', { model: 'qwen3p8-coder', reason: 'standard: feature' }),
    );
    expect(card.querySelector('[data-ui="subagent-worker"]')).toBeNull();
    expect(within(card).queryByText(new RegExp(t('ui.chat.crew.card.worker.round', { round: '1' }), 'u'))).toBeNull();
  });
});

const SPEND: WorkerSpendSummary = {
  workers: 2,
  workerCostUsd: 0.078,
  unpricedCalls: 0,
  parentModelId: 'claude-opus-5-5',
  parentAloneUsd: 1.0965,
};

describe('the savings line', () => {
  it('sets what the workers spent against the parent alone', () => {
    expect(workerSpendLine(SPEND)).toBe(
      t('ui.chat.crew.workerSpend.line', {
        workers: formatUsd(0.078),
        model: 'claude-opus-5-5',
        alone: formatUsd(1.0965),
      }),
    );
  });

  it('is a floor when a worker call had no known price, and says so when there is no estimate', () => {
    expect(workerSpendLine({ ...SPEND, unpricedCalls: 1, parentAloneUsd: null })).toBe(
      t('ui.chat.crew.workerSpend.noEstimate', {
        workers: t('ui.chat.crew.workerSpend.floor', { amount: formatUsd(0.078) }),
      }),
    );
  });

  const snapshot = (workerSpend: WorkerSpendSummary | null): CrewSnapshot => ({
    members: [member({ worker: QWEN })],
    costUsd: 0.078,
    allowed: null,
    workerSpend,
  });

  it('ends the crew bar when the session named a worker, and never otherwise', () => {
    const { container, unmount } = render(
      <CrewBar snapshot={snapshot(SPEND)} open={false} onToggle={() => undefined} />,
    );
    expect(container.querySelector('[data-ui="crew-worker-spend"]')).toHaveTextContent(workerSpendLine(SPEND));
    expect(screen.getByRole('button')).toHaveAccessibleName(
      new RegExp(workerSpendLine(SPEND).replace(/[$.]/gu, '\\$&'), 'u'),
    );
    unmount();
    const without = render(<CrewBar snapshot={snapshot(null)} open={false} onToggle={() => undefined} />);
    expect(without.container.querySelector('[data-ui="crew-worker-spend"]')).toBeNull();
  });

  it('starts the phone’s crew sheet, with the count of workers', () => {
    render(
      <CrewPanel
        snapshot={snapshot(SPEND)}
        variant="sheet"
        open
        onOpenChange={() => undefined}
        onAction={() => undefined}
        onOpen={() => undefined}
      />,
    );
    const line = document.querySelector('[data-ui="crew-worker-spend"]');
    expect(line).toHaveTextContent(t('ui.chat.crew.workerSpend.count.other', { count: '2' }));
    expect(line).toHaveTextContent(workerSpendLine(SPEND));
  });
});
