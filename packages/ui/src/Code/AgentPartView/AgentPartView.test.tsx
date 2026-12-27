import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AGENT_PART_TYPES,
  type AgentPart,
  type CommandPart,
  type FileEditPart,
  type PermissionRequestPart,
  type TestRunPart,
} from '../../../../../src/api/contract/index.ts';
import { t } from '../../../../../src/copy/index.ts';
import type { AgentPartsContextValue, AgentPlanCardProps, CardedAgentPartType } from '../../types.ts';
import { AgentPartsProvider, AgentPartView } from './AgentPartView.tsx';
import { useAgentParts } from './context.ts';
import { AGENT_PART_RENDERERS } from './registry.ts';

afterEach(cleanup);

const plan: AgentPart = { type: 'plan', id: 'plan-1', todos: [{ id: 'a', content: 'Fix add', status: 'pending' }] };
const editPart: FileEditPart = {
  type: 'file_edit',
  id: 'edit-1',
  path: 'src/math.ts',
  action: 'modify',
  baseHash: 'sha256:0',
  hunks: [{ index: 0, oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '+b'], decision: 'pending' }],
  status: 'pending',
  summary: '',
  resultHash: null,
};
const commandPart: CommandPart = {
  type: 'command',
  id: 'cmd-1',
  command: 'pnpm test',
  cwd: '.',
  streamId: 'stream-1',
  status: 'running',
  exitCode: null,
  output: 'from the part',
  durationMs: null,
};
const permission: PermissionRequestPart = {
  type: 'permission_request',
  id: 'perm-registry',
  action: 'edit',
  tool: 'fs.write',
  target: 'src/math.ts',
  cwd: null,
  sessionRule: 'edits',
  options: ['allow_once', 'deny'],
  status: 'pending',
  decision: null,
};
const testRun: TestRunPart = {
  type: 'test_run',
  id: 'test-1',
  runId: 'run-1',
  command: 'pnpm test',
  status: 'failed',
  summary: { total: 2, passed: 1, failed: 1, skipped: 0, durationMs: 10 },
  failures: [{ fullName: 'add', message: 'boom', path: 'src/math.test.ts', line: 4 }],
};
const checkpoint: AgentPart = {
  type: 'checkpoint',
  id: 'cp-part',
  checkpointId: 'cp-1',
  label: 'Before',
  files: ['src/math.ts'],
  createdAt: '2026-10-14T08:05:00Z',
  restoredAt: null,
};

/** The kinds whose card ships in this library (the W2 runtime kinds get theirs from their lanes). */
type CardedPart = Extract<AgentPart, { readonly type: CardedAgentPartType }>;
const CARDED: readonly CardedAgentPartType[] = [
  'plan',
  'file_edit',
  'command',
  'permission_request',
  'test_run',
  'checkpoint',
  'question',
];
const ALL: readonly CardedPart[] = [plan, editPart, commandPart, permission, testRun, checkpoint];

function renderWith(part: AgentPart, value?: AgentPartsContextValue) {
  return render(
    value === undefined ? (
      <AgentPartView part={part} />
    ) : (
      <AgentPartsProvider value={value}>
        <AgentPartView part={part} />
      </AgentPartsProvider>
    ),
  );
}

describe('the agent part registry', () => {
  it('has exactly one card per AGENT_PART_TYPES kind', () => {
    expect(Object.keys(AGENT_PART_RENDERERS).sort()).toEqual([...CARDED].sort());
    // Every other contract kind is one the library leaves to a provider (drawn as nothing until one has a card).
    expect(AGENT_PART_TYPES.filter((type) => !(CARDED as readonly string[]).includes(type))).toEqual([
      'subagent_started',
      'subagent_result',
      'known_unknowns',
      'plan_step',
      'review_hunk',
      'question_batch',
      'hand_back',
      'choice_pick',
      'model_route',
      'hub_approval',
      'hub_publish',
      'steer',
      'peer_message',
    ]);
  });
});

describe('AgentPartView', () => {
  it.each(ALL.map((part) => [part.type, part] as const))('draws a %s part with its card', (type, part) => {
    renderWith(part);
    const card = screen.getByRole('group', { name: new RegExp(`^${t(`ui.code.parts.kind.${type}`)}`) });
    // PermissionPrompt is built on the approval card (packages/ui/src/Approval); every other part on PartCard.
    expect(card).toHaveAttribute('data-ui', type === 'permission_request' ? 'approval-card' : 'part-card');
  });

  it('without a provider every card is read-only', () => {
    for (const part of ALL) {
      renderWith(part);
      const card = screen.getByRole('group', { name: new RegExp(`^${t(`ui.code.parts.kind.${part.type}`)}`) });
      // No action bar and no per-hunk decision: only content controls (copy the output, show the files) remain.
      expect(card.querySelector('[data-ui="action-bar"]'), part.type).toBeNull();
      expect(within(card).queryByRole('button', { name: t('ui.code.diff.accept') }), part.type).toBeNull();
      cleanup();
    }
  });

  it('sends a card’s actions through the provider, and waits on the busy parts', async () => {
    const onAction = vi.fn();
    const { rerender } = renderWith(permission, { onAction, mode: 'plan' });
    expect(screen.getByText(t('ui.code.chrome.mode.plan'), { exact: false })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: t('ui.code.parts.permission.decision.deny') }));
    expect(onAction).toHaveBeenCalledWith({ kind: 'permission', requestId: 'perm-registry', decision: 'deny' });
    rerender(
      <AgentPartsProvider value={{ onAction, busyIds: new Set(['perm-registry']) }}>
        <AgentPartView part={permission} />
      </AgentPartsProvider>,
    );
    // The answer just sent shows its spinner and keeps focus (aria-disabled); either way it cannot be pressed again.
    expect(
      screen
        .getByRole('button', { name: t('ui.code.parts.permission.decision.deny') })
        .matches(':disabled, [aria-disabled="true"]'),
    ).toBe(true);
  });

  it('hands a command its live output, a file edit its diff opener and a test run its location opener', async () => {
    const user = userEvent.setup();
    const outputFor = vi.fn((streamId: string) => (streamId === 'stream-1' ? 'live from the stream' : undefined));
    renderWith(commandPart, { outputFor });
    expect(
      screen.getByRole('region', { name: t('ui.code.parts.command.output', { command: 'pnpm test' }) }),
    ).toHaveTextContent('live from the stream');
    cleanup();

    const onOpenDiff = vi.fn();
    renderWith(editPart, { onOpenDiff });
    await user.click(screen.getByRole('button', { name: t('ui.code.parts.fileEdit.review') }));
    expect(onOpenDiff).toHaveBeenCalledWith(editPart);
    cleanup();

    const onOpenLocation = vi.fn();
    renderWith(testRun, { onOpenLocation });
    await user.click(
      screen.getByRole('button', { name: t('ui.code.tree.tests.location', { path: 'src/math.test.ts', line: '4' }) }),
    );
    expect(onOpenLocation).toHaveBeenCalledWith({ path: 'src/math.test.ts', line: 4 });
  });

  it('lets a provider swap one card for a team’s own, which can read the provider too', () => {
    function OwnPlan({ part }: AgentPlanCardProps) {
      const { mode } = useAgentParts();
      return <p>{`${String(part.todos.length)} to-dos in ${mode ?? 'no mode'}`}</p>;
    }
    renderWith(plan, { renderers: { plan: OwnPlan }, mode: 'ask' });
    expect(screen.getByText('1 to-dos in ask')).toBeInTheDocument();
    expect(screen.queryByRole('group')).toBeNull();
    cleanup();
    // The other kinds keep the library's cards.
    renderWith(checkpoint, { renderers: { plan: OwnPlan } });
    expect(
      screen.getByRole('group', { name: new RegExp(`^${t('ui.code.parts.kind.checkpoint')}`) }),
    ).toBeInTheDocument();
  });

  it('draws nothing for a kind it does not know (a newer server)', () => {
    const { container } = render(<AgentPartView part={{ type: 'future_kind', id: 'x' } as unknown as AgentPart} />);
    expect(container).toBeEmptyDOMElement();
  });
});
