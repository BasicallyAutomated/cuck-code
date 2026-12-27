/**
 * The steps that wait on the person are cards in the desk's chat too (2026-12-11): a command handed back with Run, a plan step
 * with its files. A person's review hunk is decided on the desk in its edit's own card, Accept or Reject per hunk
 * (backlog per-hunk-review: that hunk alone; the hunk is not drawn a second time as a card of its own there). Only the
 * phone's timeline drew them; the desk's transcript drew nothing for these kinds (negative control: before this
 * change none of the three markers is in its transcript).
 *
 * Over the real AgentPanel with a reply that carries the parts.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type { CodeProject, Message } from '../../../../src/api/contract/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { SAMPLE_PROJECT_ID, SAMPLE_SESSION_ID } from '../../../../src/mocks/code.mock.ts';
import { workspaceKeys } from '../../../../src/features/code/queries.ts';
import type { AgentController, AgentState } from '../../../../src/features/code/state/agent.ts';
import { resetDrafts } from '../../../../src/app/chat-surface/composer/drafts.ts';
import { WorkspaceContext, type WorkspaceValue } from '../../../../src/features/code/state/workspace.ts';
import { AgentPanel } from '../../../../src/features/code/views/AgentPanel.tsx';
import { createFakeLayoutController, createTestServices, TestProviders } from '../../shell/harness.tsx';
import { hunkRangeLabel } from '@cuckcode/ui';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';

const handles: ApiClientHandle[] = [];
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  resetDrafts();
  for (const handle of handles.splice(0)) handle.dispose();
});

const at = '2026-12-11T08:00:00.000Z';
const hunk = { oldStart: 3, oldLines: 2, newStart: 3, newLines: 3, lines: [' keep', '-old', '+new', '+more'] };
const stepMessages: Message[] = [
  {
    id: 'u1',
    conversationId: SAMPLE_SESSION_ID,
    role: 'user',
    content: 'Tidy the module',
    status: 'complete',
    position: 1,
    createdAt: at,
  },
  {
    id: 'a1',
    conversationId: SAMPLE_SESSION_ID,
    role: 'assistant',
    content: '',
    status: 'complete',
    position: 2,
    createdAt: at,
    parts: [
      {
        type: 'file_edit',
        id: 'e1',
        path: 'src/a.ts',
        action: 'modify',
        baseHash: 'h0',
        hunks: [{ ...hunk, index: 0, decision: 'pending' }],
        status: 'pending',
        summary: 'Tidy a',
        resultHash: null,
      },
      { type: 'review_hunk', id: 'h1', path: 'src/a.ts', hunk, by: 'person', verdict: 'pending', comment: null },
      {
        type: 'hand_back',
        id: 'hb1',
        kind: 'run',
        command: 'pnpm install --frozen-lockfile',
        cwd: null,
        sessionId: SAMPLE_SESSION_ID,
        refusal: null,
        argsHash: 'abc123',
        status: 'offered',
        result: null,
        createdAt: at,
        ranAt: null,
      },
      {
        type: 'plan_step',
        id: 'ps1',
        planId: 'pl1',
        stepId: '1',
        title: 'Split the parser',
        status: 'in_progress',
        files: ['src/parser.ts', 'src/lexer.ts'],
        laneId: null,
      },
    ],
  },
];

function setup() {
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  const state = {
    status: 'ready',
    error: null,
    session: {
      id: SAMPLE_SESSION_ID,
      toolHost: 'server',
      permissionMode: 'ask',
      status: 'open',
      title: '',
      updatedAt: '2026-12-09T08:00:00.000Z',
    },
    messages: stepMessages,
    hostPrompts: [],
    running: false,
    busyIds: new Set<string>(),
    outputs: {},
    turnError: null,
    modeRefused: null,
    notice: null,
    choice: { modelId: null, effort: null },
    prefill: null,
    older: null,
    loadingOlder: false,
    olderError: null,
    steers: [],
    reattached: null,
    reconnecting: false,
  } as unknown as AgentState;
  const resendFrom = vi.fn(() => Promise.resolve(true));
  const send = vi.fn();
  const act = vi.fn(() => Promise.resolve());
  const agent = {
    state: () => state,
    subscribe: () => () => undefined,
    prefill: vi.fn(),
    resend: vi.fn(() => Promise.resolve()),
    resendFrom,
    regenerate: vi.fn(() => Promise.resolve()),
    fork: vi.fn(() => Promise.resolve(true)),
    retry: vi.fn(() => Promise.resolve()),
    stop: vi.fn(),
    clearPrefill: vi.fn(),
    send,
    act,
    start: vi.fn(),
  } as unknown as AgentController;
  const workspace = {
    project: { id: SAMPLE_PROJECT_ID, name: 'Shop' } as unknown as CodeProject,
    backend: { kind: 'server', projectId: SAMPLE_PROJECT_ID, toolHost: 'server' },
    keys: workspaceKeys(SAMPLE_PROJECT_ID, 'server'),
    agent,
    editor: { entries: [] },
    refresh: vi.fn(),
    openFile: () => undefined,
    switches: codeWorkspaceSwitches('web'),
  } as unknown as WorkspaceValue;
  const services = createTestServices({
    api: handle.client,
    apiHandle: handle,
    markdown: { store: { get: () => undefined, subscribe: () => () => undefined } } as unknown as MarkdownClient,
  });
  render(
    <TestProviders services={services} layout={createFakeLayoutController('expanded')}>
      <MemoryRouter>
        <WorkspaceContext value={workspace}>
          <AgentPanel />
        </WorkspaceContext>
      </MemoryRouter>
    </TestProviders>,
  );
  return { act };
}

describe('the steps that wait on the person, in the desk’s chat', () => {
  it('draws the hand-back and the plan step as cards, and a hunk is decided on its own in its edit’s card', async () => {
    const { act } = setup();
    const transcript = await screen.findByRole('region', { name: String(t('code.agent.transcript')) });
    const handBack = await waitFor(() => {
      const card = transcript.querySelector('[data-ui="phone-hand-back"]');
      expect(card).not.toBeNull();
      return card as HTMLElement;
    });
    expect(within(handBack).getByText('pnpm install --frozen-lockfile')).toBeTruthy();
    const planStep = transcript.querySelector('[data-ui="phone-plan-step"]');
    expect(planStep).not.toBeNull();
    expect(within(planStep as HTMLElement).getByText('Split the parser')).toBeTruthy();
    // The hunk is drawn once, in its edit's card, and its Accept decides that one hunk.
    expect(transcript.querySelector('[data-ui="phone-review-hunk"]')).toBeNull();
    const hunkActions = within(transcript).getByRole('group', { name: hunkRangeLabel(hunk) });
    fireEvent.click(within(hunkActions).getByRole('button', { name: String(t('ui.code.diff.accept')) }));
    expect(act).toHaveBeenCalledWith({ kind: 'edit', editId: 'e1', hunks: [{ index: 0, decision: 'accepted' }] });
  });
});
