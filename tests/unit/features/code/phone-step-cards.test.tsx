/**
 * Review hunks, hand-backs and plan steps are cards on the phone, and can be acted on there (backlog
 * phone-steps-actionable, from Chat One). The phone's timeline drew each as a one-line "Waiting" step; it now draws
 * a card in its place: a hunk is accepted or rejected on its own (the `review` action; backlog per-hunk-review — it
 * was the whole edit's Accept all / Reject all), a hand-back shows its command and Run, a plan step shows its files
 * and opens the plan. On the wider layout the edit's own card draws each hunk with Accept and Reject, so the person's
 * hunk cards are not drawn a second time there.
 *
 * Over a real controller and the real PhoneChat, a saved session whose last reply carries the part.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type { CodeProject, CodeSession, Message } from '../../../../src/api/contract/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import { t } from '../../../../src/copy/index.ts';
import { workspaceKeys } from '../../../../src/features/code/queries.ts';
import { createAgentController, type AgentController } from '../../../../src/features/code/state/agent.ts';
import { WorkspaceContext, type WorkspaceValue } from '../../../../src/features/code/state/workspace.ts';
import { PhoneChat } from '../../../../src/features/code/views/phone/PhoneChat.tsx';
import { hunkRangeLabel } from '@cuckcode/ui';
import type { LayoutClass } from '../../../../src/app/shell/index.ts';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';
import { createFakeLayoutController, createTestServices, TestProviders } from '../../shell/harness.tsx';

const iso = '2026-12-05T10:00:00.000Z';

const session: CodeSession = {
  id: 's1',
  projectId: 'p1',
  title: 'Minimap',
  permissionMode: 'ask',
  toolHost: 'server',
  toolsets: ['files', 'commands', 'git', 'tests'],
  status: 'idle',
  rules: { edits: false, commands: [], tools: [] },
  messageCount: 2,
  createdAt: iso,
  updatedAt: iso,
};

const hunk = { oldStart: 3, oldLines: 2, newStart: 3, newLines: 3, lines: [' keep', '-old', '+new', '+more'] };

const withParts = (parts: NonNullable<Message['parts']>): readonly Message[] => [
  {
    id: 'u1',
    conversationId: 's1',
    role: 'user',
    content: 'Tidy the module',
    status: 'complete',
    position: 1,
    createdAt: iso,
  },
  {
    id: 'r1',
    conversationId: 's1',
    role: 'assistant',
    content: '',
    status: 'complete',
    position: 2,
    createdAt: iso,
    parts,
  },
];

const edit = {
  type: 'file_edit' as const,
  id: 'e1',
  path: 'src/a.ts',
  action: 'modify' as const,
  baseHash: 'h0',
  hunks: [{ ...hunk, index: 0, decision: 'pending' as const }],
  status: 'pending' as const,
  summary: 'Tidy a',
  resultHash: null,
};
const reviewHunk = {
  type: 'review_hunk' as const,
  id: 'h1',
  path: 'src/a.ts',
  hunk,
  by: 'person' as const,
  verdict: 'pending' as const,
  comment: null,
};
const handBack = {
  type: 'hand_back' as const,
  id: 'hb1',
  kind: 'run' as const,
  command: 'pnpm install --frozen-lockfile',
  cwd: null,
  sessionId: 's1',
  refusal: null,
  argsHash: 'abc123',
  status: 'offered' as const,
  result: null,
  createdAt: iso,
  ranAt: null,
};
const planStep = {
  type: 'plan_step' as const,
  id: 'ps1',
  planId: 'pl1',
  stepId: '1',
  title: 'Split the parser',
  status: 'in_progress' as const,
  files: ['src/parser.ts', 'src/lexer.ts'],
  laneId: null,
};

const markdown = {
  store: {
    get: () => undefined,
    subscribe: () => () => undefined,
    onStreamPublish: () => () => undefined,
  },
} as unknown as MarkdownClient;

function setup(messages: readonly Message[]) {
  const page = <T,>(data: readonly T[]) => Promise.resolve({ data, prevCursor: null, nextCursor: null });
  const api = {
    listCodeSessions: vi.fn(() => page([session])),
    startCodeSession: vi.fn(),
    getCodeSession: vi.fn(() => Promise.resolve(session)),
    listCodeSessionMessages: vi.fn(() => page(messages)),
    updateCodeSession: vi.fn(() => Promise.resolve(session)),
    actOnCodePart: vi.fn(),
    rewindCodeSession: vi.fn(),
    forkCodeSession: vi.fn(),
    sendCodeMessage: vi.fn(),
    steerCodeMessage: vi.fn(),
  };
  const startTurn = vi.fn(() => ({
    docId: 'reply-2',
    done: new Promise(() => undefined),
    cancel: vi.fn(),
    detach: vi.fn(),
  }));
  const backend = {
    kind: 'server',
    projectId: 'p1',
    toolHost: 'server',
    startTurn,
    commandOutput: () => null,
    hostPermissions: null,
    restoreCheckpoint: null,
  } as unknown as CodeWorkspaceBackend;
  const agent = createAgentController({
    api,
    backend,
    markdown: { openStream: vi.fn(), closeStream: vi.fn(), renderMessages: vi.fn(() => Promise.resolve()) },
    switches: codeWorkspaceSwitches('web'),
    permissionMode: 'ask',
  });
  return { agent, backend, startTurn };
}

function Phone({
  agent,
  backend,
  onOpenPlan,
}: {
  readonly agent: AgentController;
  readonly backend: CodeWorkspaceBackend;
  readonly onOpenPlan?: () => void;
}) {
  useEffect(() => {
    void agent.start();
  }, [agent]);
  const [workspace] = useState(
    () =>
      ({
        project: { id: 'p1', name: 'App' } as unknown as CodeProject,
        backend,
        switches: codeWorkspaceSwitches('web'),
        keys: workspaceKeys('p1', 'server'),
        agent,
        editor: { entries: [], open: () => undefined },
        refresh: vi.fn(),
        openFile: () => undefined,
      }) as unknown as WorkspaceValue,
  );
  return (
    <WorkspaceContext value={workspace}>
      <PhoneChat onViewDiff={() => undefined} {...(onOpenPlan === undefined ? {} : { onOpenPlan })} />
    </WorkspaceContext>
  );
}

const handles: ApiClientHandle[] = [];
// No ResizeObserver here: the one chat's transcript then draws its rows whole, in a plain region (jsdom lays out
// nothing for its virtual list), as the desk's tests read it.
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderPhone(
  messages: readonly Message[],
  onOpenPlan?: () => void,
  layout: LayoutClass = 'compact',
): { agent: AgentController; handle: ApiClientHandle } {
  const { agent, backend } = setup(messages);
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  render(
    <TestProviders
      services={createTestServices({ api: handle.client, apiHandle: handle, markdown })}
      layout={createFakeLayoutController(layout)}
    >
      <MemoryRouter>
        <Phone agent={agent} backend={backend} {...(onOpenPlan === undefined ? {} : { onOpenPlan })} />
      </MemoryRouter>
    </TestProviders>,
  );
  return { agent, handle };
}

/** The step's card in the one chat's conversation (2026-12-11: one chat; it was the phone timeline's own). */
const stepOf = async (): Promise<HTMLElement> => {
  const transcript = await screen.findByRole('region', { name: String(t('code.agent.transcript')) });
  return await waitFor(() => {
    const item = transcript.querySelector(
      '[data-ui="phone-review-hunk"], [data-ui="phone-hand-back"], [data-ui="phone-plan-step"]',
    );
    expect(item).not.toBeNull();
    return item as HTMLElement;
  });
};

describe('a review hunk on the phone', () => {
  it('shows its lines and is accepted or rejected on its own (the review action), named by its lines', async () => {
    const rendered = renderPhone(withParts([edit, reviewHunk]));
    const act = vi.spyOn(rendered.agent, 'act').mockResolvedValue(undefined);
    const step = await stepOf();
    const card = within(step);
    expect(card.getByText(/\+new/)).toBeTruthy();
    expect(card.getByRole('group', { name: hunkRangeLabel(hunk) })).toBeTruthy();
    fireEvent.click(card.getByRole('button', { name: String(t('ui.code.diff.accept')) }));
    expect(act).toHaveBeenCalledWith({ kind: 'review', partId: 'h1', verdict: 'approved' });
    // Reject first opens the hunk's note for the agent (optional); Reject there sends it.
    fireEvent.click(card.getByRole('button', { name: String(t('ui.code.diff.reject')) }));
    expect(act).not.toHaveBeenCalledWith(expect.objectContaining({ verdict: 'changes_requested' }));
    fireEvent.click(card.getByRole('button', { name: String(t('ui.code.diff.reject')) }));
    expect(act).toHaveBeenCalledWith({ kind: 'review', partId: 'h1', verdict: 'changes_requested' });
    // Never the whole edit from a hunk's card: Accept all / Reject all are the edit's own card's.
    expect(act).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'edit' }));
    expect(card.queryByRole('button', { name: String(t('ui.code.parts.fileEdit.acceptAll')) })).toBeNull();
    rendered.agent.dispose();
  });

  it("Reject's note: focused, sent with the hunk by Enter; Escape goes back to Reject sending nothing", async () => {
    const rendered = renderPhone(withParts([edit, reviewHunk]));
    const act = vi.spyOn(rendered.agent, 'act').mockResolvedValue(undefined);
    const card = within(await stepOf());
    fireEvent.click(card.getByRole('button', { name: String(t('ui.code.diff.reject')) }));
    const note = card.getByRole('textbox', { name: String(t('ui.code.diff.rejectNote.label')) });
    await waitFor(() => {
      expect(document.activeElement).toBe(note);
    });
    fireEvent.change(note, { target: { value: 'drafted' } });
    fireEvent.keyDown(note, { key: 'Escape' });
    expect(card.queryByRole('textbox')).toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(card.getByRole('button', { name: String(t('ui.code.diff.reject')) }));
    });
    expect(act).not.toHaveBeenCalled();
    fireEvent.click(card.getByRole('button', { name: String(t('ui.code.diff.reject')) }));
    const again = card.getByRole('textbox', { name: String(t('ui.code.diff.rejectNote.label')) });
    expect(again).toHaveProperty('value', '');
    fireEvent.change(again, { target: { value: '  Keep the old name  ' } });
    fireEvent.keyDown(again, { key: 'Enter' });
    expect(act).toHaveBeenCalledWith({
      kind: 'review',
      partId: 'h1',
      verdict: 'changes_requested',
      comment: 'Keep the old name',
    });
    rendered.agent.dispose();
  });

  it('offers no buttons when no edit of that file waits', async () => {
    const { agent } = renderPhone(withParts([reviewHunk]));
    const card = within(await stepOf());
    expect(card.getByText(/\+new/)).toBeTruthy();
    expect(card.queryByRole('button', { name: String(t('ui.code.diff.accept')) })).toBeNull();
    expect(card.queryByRole('button', { name: String(t('ui.code.parts.fileEdit.acceptAll')) })).toBeNull();
    agent.dispose();
  });

  it('a decided hunk says how it was decided, with its note, and offers no buttons', async () => {
    const decided = { ...reviewHunk, verdict: 'changes_requested' as const, comment: 'Keep the old name' };
    const { agent } = renderPhone(withParts([edit, decided]));
    const card = within(await stepOf());
    expect(card.getByText(String(t('ui.code.diff.decision.rejected')))).toBeTruthy();
    expect(card.getByText('Keep the old name')).toBeTruthy();
    expect(card.queryByRole('button', { name: String(t('ui.code.diff.accept')) })).toBeNull();
    agent.dispose();
  });

  it('on the wider layout the edit’s own card holds the hunk (Accept, Reject): no second card for it', async () => {
    const reviewer = { ...reviewHunk, id: 'h2', by: 'reviewer' as const, comment: 'Looks right' };
    const { agent } = renderPhone(withParts([edit, reviewHunk, reviewer]), undefined, 'expanded');
    // The reviewer's note is still drawn; the person's own hunk card is not.
    const step = await stepOf();
    expect(within(step).getByText('Looks right')).toBeTruthy();
    const transcript = screen.getByRole('region', { name: String(t('code.agent.transcript')) });
    expect(transcript.querySelectorAll('[data-ui="phone-review-hunk"]')).toHaveLength(1);
    expect(within(transcript).getByRole('group', { name: hunkRangeLabel(hunk) })).toBeTruthy();
    agent.dispose();
  });
});

describe('a hand-back on the phone', () => {
  it('shows the command and runs exactly it', async () => {
    const { agent, handle } = renderPhone(withParts([handBack]));
    const run = vi
      .spyOn(handle.client, 'runHandBack')
      .mockResolvedValue({ ...handBack, status: 'succeeded', result: { exitCode: 0, output: 'ok', durationMs: 5 } });
    const card = within(await stepOf());
    expect(card.getByText('pnpm install --frozen-lockfile')).toBeTruthy();
    fireEvent.click(card.getByRole('button', { name: String(t('ui.chat.handBack.run')) }));
    await waitFor(() => {
      expect(run).toHaveBeenCalledWith('hb1', { command: 'pnpm install --frozen-lockfile', argsHash: 'abc123' });
    });
    expect(await card.findByText(String(t('ui.chat.handBack.ran')))).toBeTruthy();
    agent.dispose();
  });
});

describe('a plan step on the phone', () => {
  it('shows its title and files and opens the plan', async () => {
    const open = vi.fn();
    const { agent } = renderPhone(withParts([planStep]), open);
    const card = within(await stepOf());
    expect(card.getByText('Split the parser')).toBeTruthy();
    expect(card.getByText(/src\/parser\.ts, src\/lexer\.ts/)).toBeTruthy();
    fireEvent.click(card.getByRole('button', { name: String(t('code.plan.review.goToPlan')) }));
    expect(open).toHaveBeenCalledTimes(1);
    agent.dispose();
  });
});
