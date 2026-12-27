/**
 * Edit and Resend in the agent panel take the conversation back to before your words (2026-12-09): Edit puts the
 * words in the composer, which says it is editing (with Cancel), and Send hands the edited words to the controller to
 * send from where the message was; Resend does the same with the words as they were. When the turns it takes back
 * changed files it asks whether the files go back too (the rewind's question); while a reply runs it asks to stop it.
 * Cancel changes nothing. Against a fake session controller, so each action is seen as the call it makes.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

const message = (over: Partial<Message> & Pick<Message, 'id' | 'role' | 'content'>): Message => ({
  conversationId: SAMPLE_SESSION_ID,
  status: 'complete',
  position: 1,
  createdAt: '2026-12-09T08:00:00.000Z',
  ...over,
});

/** Two turns; the first reply edited a file (with its checkpoint) when `files` says so. */
const messages = (files: boolean): Message[] => [
  message({ id: 'u1', role: 'user', content: 'Fix the cache' }),
  message({
    id: 'a1',
    role: 'assistant',
    content: 'Done.',
    ...(files
      ? {
          parts: [
            {
              type: 'checkpoint',
              id: 'cp-part',
              checkpointId: 'cp1',
              label: 'before turn',
              files: ['src/cache.ts'],
              createdAt: '2026-12-09T08:00:00.000Z',
              restoredAt: null,
            },
            { type: 'tool_call', id: 'c1', name: 'edit_file', input: '{"path":"src/cache.ts"}' },
            { type: 'text', text: 'Done.' },
          ],
        }
      : {}),
  }),
  message({ id: 'u2', role: 'user', content: 'Now the tests' }),
  message({ id: 'a2', role: 'assistant', content: 'They pass.' }),
];

function setup(options: { running?: boolean; files?: boolean; refused?: boolean } = {}) {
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
    messages: messages(options.files ?? false),
    hostPrompts: [],
    running: options.running ?? false,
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
  const resendFrom = vi.fn(() => Promise.resolve(options.refused !== true));
  const send = vi.fn();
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
  return { agent, resendFrom, send };
}

/** The first message of yours' actions (the earlier turn). */
const firstOfMine = async (): Promise<HTMLElement> =>
  (await screen.findAllByRole('group', { name: t('chatSurface.message.actions') }))[0] as HTMLElement;

const editingTitle = () => screen.queryByText(String(t('code.agent.editing.title')));

async function resendFirst(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(within(await firstOfMine()).getByRole('button', { name: /More/ }));
  await user.click(await screen.findByRole('menuitem', { name: t('chatSurface.message.resend') }));
}

describe('editing a message of yours', () => {
  it('puts its words in the composer, says it is editing, and sends the edit from where the message was', async () => {
    const user = userEvent.setup();
    const { resendFrom, send } = setup();
    await user.click(within(await firstOfMine()).getByRole('button', { name: /^Edit/ }));
    expect(editingTitle()).toBeVisible();
    const field = screen.getByRole('textbox');
    expect(field).toHaveValue('Fix the cache');
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: 'Fix the cache, keep the TTL' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await vi.waitFor(() => {
      expect(resendFrom).toHaveBeenCalledWith('u1', 'Fix the cache, keep the TTL', 'conversation');
    });
    // Never on top of everything.
    expect(send).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(editingTitle()).toBeNull();
    });
    expect(screen.getByRole('textbox')).toHaveValue('');
  });

  it('Cancel leaves everything as it was: nothing sent, the draft back', async () => {
    const user = userEvent.setup();
    const { resendFrom, send } = setup();
    const field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: 'half a thought' } });
    await user.click(within(await firstOfMine()).getByRole('button', { name: /^Edit/ }));
    expect(screen.getByRole('textbox')).toHaveValue('Fix the cache');
    await user.click(screen.getByRole('button', { name: String(t('code.agent.editing.cancel')) }));
    expect(editingTitle()).toBeNull();
    expect(screen.getByRole('textbox')).toHaveValue('half a thought');
    expect(resendFrom).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('stays open with the edit when going back is refused', async () => {
    const user = userEvent.setup();
    const { resendFrom } = setup({ refused: true });
    await user.click(within(await firstOfMine()).getByRole('button', { name: /^Edit/ }));
    const field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: 'Fix it differently' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await vi.waitFor(() => {
      expect(resendFrom).toHaveBeenCalledTimes(1);
    });
    expect(editingTitle()).toBeVisible();
    expect(screen.getByRole('textbox')).toHaveValue('Fix it differently');
  });

  it('asks whether the files go back too when the turns it takes back changed files', async () => {
    const user = userEvent.setup();
    const { resendFrom } = setup({ files: true });
    await user.click(within(await firstOfMine()).getByRole('button', { name: /^Edit/ }));
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    const dialog = await screen.findByRole('dialog', { name: String(t('chatSurface.message.resendFrom.title')) });
    expect(
      within(dialog).getByRole('radio', { name: new RegExp(String(t('chatSurface.rewind.conversation'))) }),
    ).toBeChecked();
    expect(within(dialog).queryByRole('radio', { name: new RegExp(String(t('chatSurface.rewind.files'))) })).toBeNull();
    await user.click(within(dialog).getByRole('radio', { name: new RegExp(String(t('chatSurface.rewind.both'))) }));
    await user.click(within(dialog).getByRole('button', { name: String(t('chatSurface.message.resendFrom.confirm')) }));
    await vi.waitFor(() => {
      expect(resendFrom).toHaveBeenCalledWith('u1', 'Fix the cache', 'conversation_and_files');
    });
  });
});

describe('resending a message of yours', () => {
  it('sends the same words from where the message was, at once when nothing else is at stake', async () => {
    const user = userEvent.setup();
    const { resendFrom, send } = setup();
    await resendFirst(user);
    await vi.waitFor(() => {
      expect(resendFrom).toHaveBeenCalledWith('u1', 'Fix the cache', 'conversation');
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('asks about the files when the turns changed them; Cancel sends nothing', async () => {
    const user = userEvent.setup();
    const { resendFrom } = setup({ files: true });
    await resendFirst(user);
    const dialog = await screen.findByRole('dialog', { name: String(t('chatSurface.message.resendFrom.title')) });
    await user.click(within(dialog).getByRole('button', { name: /cancel/i }));
    expect(resendFrom).not.toHaveBeenCalled();
  });

  it('asks to stop a running reply first, then sends from where the message was', async () => {
    const user = userEvent.setup();
    const { resendFrom } = setup({ running: true });
    await resendFirst(user);
    expect(resendFrom).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: t('chatSurface.message.resendRunning.confirm') }));
    await vi.waitFor(() => {
      expect(resendFrom).toHaveBeenCalledWith('u1', 'Fix the cache', 'conversation');
    });
  });
});
