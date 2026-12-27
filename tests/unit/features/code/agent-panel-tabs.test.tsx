/**
 * The agent panel as one chat with its sections as tabs (a drop-down menu when narrow), and the chat's own actions:
 * thoughts shown whole, copy, edit, resend (asking first while a turn runs), regenerate, fork, retry. Against a fake
 * session controller, so each action is seen as the call it makes.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type { ApiErrorBody, CodeProject, Message } from '../../../../src/api/contract/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { SAMPLE_PROJECT_ID, SAMPLE_SESSION_ID } from '../../../../src/mocks/code.mock.ts';
import { workspaceKeys } from '../../../../src/features/code/queries.ts';
import type { AgentController, AgentState } from '../../../../src/features/code/state/agent.ts';
import { WorkspaceContext, type WorkspaceValue } from '../../../../src/features/code/state/workspace.ts';
import { AgentPanel } from '../../../../src/features/code/views/AgentPanel.tsx';
import { createFakeLayoutController, createTestServices, TestProviders } from '../../shell/harness.tsx';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';

const handles: ApiClientHandle[] = [];
// jsdom draws no layout and has no scrollIntoView; a running reply scrolls itself into view.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  for (const handle of handles.splice(0)) handle.dispose();
});

const message = (over: Partial<Message> & Pick<Message, 'id' | 'role' | 'content'>): Message => ({
  conversationId: SAMPLE_SESSION_ID,
  status: 'complete',
  position: 1,
  createdAt: '2026-09-30T15:00:00.000Z',
  ...over,
});

const MESSAGES: Message[] = [
  message({ id: 'u1', role: 'user', content: 'Fix the cache' }),
  message({
    id: 'a1',
    role: 'assistant',
    content: 'Done.',
    parts: [
      { type: 'thinking', text: 'Read the file', durationMs: 0 },
      { type: 'thinking', text: ' then the test', durationMs: 1500 },
    ],
  }),
];

function setup(
  options: {
    running?: boolean;
    messages?: Message[];
    turnError?: boolean | ApiErrorBody;
    layout?: 'expanded' | 'compact';
  } = {},
) {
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
      updatedAt: '2026-11-28T00:00:00.000Z',
    },
    messages: options.messages ?? MESSAGES,
    hostPrompts: [],
    running: options.running ?? false,
    busyIds: new Set<string>(),
    outputs: {},
    turnError:
      options.turnError === true
        ? { code: 'internal', message: 'x', requestId: 'r', retryable: true }
        : typeof options.turnError === 'object'
          ? options.turnError
          : null,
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
  const agent = {
    state: () => state,
    subscribe: () => () => undefined,
    prefill: vi.fn(),
    resend: vi.fn(() => Promise.resolve()),
    resendFrom: vi.fn(() => Promise.resolve(true)),
    regenerate: vi.fn(() => Promise.resolve()),
    fork: vi.fn(() => Promise.resolve(true)),
    retry: vi.fn(() => Promise.resolve()),
    stop: vi.fn(),
    clearPrefill: vi.fn(),
    send: vi.fn(),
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
    <TestProviders services={services} layout={createFakeLayoutController(options.layout ?? 'expanded')}>
      <MemoryRouter>
        <WorkspaceContext value={workspace}>
          <AgentPanel />
        </WorkspaceContext>
      </MemoryRouter>
    </TestProviders>,
  );
  return agent as unknown as Record<
    'prefill' | 'resend' | 'resendFrom' | 'regenerate' | 'fork' | 'retry',
    ReturnType<typeof vi.fn>
  >;
}

describe('the sections', () => {
  it('shows the chat filling the panel with the sections as tabs, the supervisor among them', async () => {
    setup();
    const list = await screen.findByRole('tablist', { name: t('code.agent.tabs.label') });
    expect(within(list).getByRole('tab', { name: new RegExp(t('code.agent.tabs.chat')) })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('textbox')).toBeVisible();
  });

  it('switches to a section and back, and remembers it for the session', async () => {
    const user = userEvent.setup();
    setup();
    const tabs = await screen.findAllByRole('tab');
    const other = tabs.find((tab) => !tab.textContent.includes(t('code.agent.tabs.chat')));
    expect(other).toBeDefined();
    await user.click(other as HTMLElement);
    expect(other).toHaveAttribute('aria-selected', 'true');
    expect(localStorage.getItem(`app.v1.agent-section.${SAMPLE_SESSION_ID}`)).not.toBeNull();
    await user.click(screen.getByRole('tab', { name: new RegExp(t('code.agent.tabs.chat')) }));
    expect(localStorage.getItem(`app.v1.agent-section.${SAMPLE_SESSION_ID}`)).toBe('chat');
  });

  it('badges the chat with what waits for the person', async () => {
    // Only the running reply's cards wait (a card that outlived its turn reads as expired, f31b2186).
    setup({
      running: true,
      messages: [
        ...MESSAGES,
        message({
          id: 'a2',
          role: 'assistant',
          content: '',
          parts: [
            {
              type: 'permission_request',
              id: 'p1',
              action: 'execute',
              tool: 'run_command',
              target: 'npm test',
              cwd: null,
              sessionRule: 'run_command',
              options: ['allow_once', 'deny'],
              status: 'pending',
              decision: null,
            } as never,
          ],
        }),
      ],
    });
    expect(await screen.findByText(t('code.agent.tabs.chatCount', { count: 1 }))).toBeInTheDocument();
  });

  it('becomes a menu when narrow, and a section chosen there shows in place of the chat', async () => {
    const user = userEvent.setup();
    setup({ layout: 'compact' });
    expect(screen.queryByRole('tablist')).toBeNull();
    const trigger = await screen.findByRole('button', { name: new RegExp(t('code.agent.tabs.chat')) });
    await user.click(trigger);
    const items = await screen.findAllByRole('menuitem');
    expect(items.length).toBeGreaterThan(1);
    const chosen = items.find((item) => !item.textContent.includes(t('code.agent.tabs.chat'))) as HTMLElement;
    const name = chosen.textContent;
    await user.click(chosen);
    // The menu button now names the chosen section, and the chat's region is hidden.
    expect(await screen.findByRole('button', { name })).toBeInTheDocument();
    expect(screen.getByRole('region', { name })).toBeVisible();
  });
});

describe('the chat actions', () => {
  it('shows the whole reasoning of a reply, folded under one block', async () => {
    const user = userEvent.setup();
    setup();
    const toggle = await screen.findByRole('button', { name: /Thought|Thinking/ });
    await user.click(toggle);
    expect(await screen.findByText(/Read the file then the test/)).toBeVisible();
  });

  it('edits (puts the words in the composer), resends unchanged and forks from a message of yours', async () => {
    const user = userEvent.setup();
    const agent = setup();
    const [mine] = await screen.findAllByRole('group', { name: t('chatSurface.message.actions') });
    await user.click(within(mine as HTMLElement).getByRole('button', { name: /^Edit/ }));
    // Edit opens the composer's editing state with the words in it; nothing is sent or rewound yet.
    expect(await screen.findByText(String(t('code.agent.editing.title')))).toBeVisible();
    expect(screen.getByRole('button', { name: String(t('code.agent.editing.cancel')) })).toBeVisible();
    expect(agent.resendFrom).not.toHaveBeenCalled();
    await user.click(within(mine as HTMLElement).getByRole('button', { name: /More/ }));
    await user.click(await screen.findByRole('menuitem', { name: t('chatSurface.message.resend') }));
    // Resend rewinds the chat to just before that message and sends it in its place.
    await waitFor(() => {
      expect(agent.resendFrom).toHaveBeenCalledWith('u1', 'Fix the cache', 'conversation');
    });
    expect(agent.resend).not.toHaveBeenCalled();
  });

  it('regenerates and forks from the agent’s reply', async () => {
    const user = userEvent.setup();
    const agent = setup();
    const groups = await screen.findAllByRole('group', { name: t('chatSurface.message.actions') });
    const reply = groups.at(-1) as HTMLElement;
    await user.click(within(reply).getByRole('button', { name: /^Regenerate/ }));
    expect(agent.regenerate).toHaveBeenCalledWith('a1');
    await user.click(within(reply).getByRole('button', { name: /More/ }));
    await user.click(await screen.findByRole('menuitem', { name: t('chatSurface.message.fork') }));
    expect(agent.fork).toHaveBeenCalledWith('a1');
  });

  it('asks before resending while a turn runs', async () => {
    const user = userEvent.setup();
    const agent = setup({ running: true });
    const [mine] = await screen.findAllByRole('group', { name: t('chatSurface.message.actions') });
    await user.click(within(mine as HTMLElement).getByRole('button', { name: /More/ }));
    await user.click(await screen.findByRole('menuitem', { name: t('chatSurface.message.resend') }));
    expect(agent.resendFrom).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: t('chatSurface.message.resendRunning.confirm') }));
    await waitFor(() => {
      expect(agent.resendFrom).toHaveBeenCalledWith('u1', 'Fix the cache', 'conversation');
    });
    expect(agent.resend).not.toHaveBeenCalled();
  });

  it('offers Retry after a failed turn', async () => {
    const user = userEvent.setup();
    const agent = setup({ turnError: true });
    await user.click(await screen.findByRole('button', { name: t('chatSurface.message.retry') }));
    expect(agent.retry).toHaveBeenCalled();
  });

  // One-chat step 3: the failed reply says so on its own row (the Failed badge, the reason, Retry), not in a note below.
  it('a reply whose picked model could not answer says why, that nothing else answered, and offers Retry on its row', async () => {
    const user = userEvent.setup();
    const said =
      "Qwen3.8 27B (local) couldn't answer: its account 'buildbox local models' was refused its key at 20:58 UTC " +
      '(re-checking every 2 min). Nothing else answered in its place. Pick another model and press Retry, or fix the ' +
      'account in Settings › AI accounts.';
    const agent = setup({
      messages: [
        message({ id: 'u1', role: 'user', content: 'Fix the cache' }),
        message({ id: 'a1', role: 'assistant', content: said, status: 'error' }),
      ],
      turnError: { code: 'model_unavailable', message: said, requestId: 'a1', retryable: false },
    });
    expect(await screen.findByText(said)).toBeVisible();
    const row = screen.getByText(said).closest('[data-ui="message-frame"]') as HTMLElement;
    expect(within(row).getByText(String(t('chat.message.failed')))).toBeVisible();
    expect(within(row).getByText(String(t('errors.code.model_unavailable')))).toBeVisible();
    // Said once: the chat's turn-error note is for errors no row shows.
    expect(
      screen.queryByText(t('chatSurface.message.turnFailed', { reason: t('errors.code.model_unavailable') }), {
        exact: false,
      }),
    ).toBeNull();
    expect(screen.getAllByRole('button', { name: t('chat.message.retry') })).toHaveLength(1);
    await user.click(within(row).getByRole('button', { name: t('chat.message.retry') }));
    expect(agent.retry).toHaveBeenCalledTimes(1);
  });
});
