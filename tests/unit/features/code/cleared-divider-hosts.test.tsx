/**
 * `/clear` in every Code transcript (chat lifecycle, design notes 2026-12-02 § C; lane L's ClearedDivider): the
 * messages from before the clear stay, folded behind "cleared, view earlier", on the desk (AgentPanel), in a projectless
 * chat (chats/ChatPage) and on the phone (PhoneChat); and `/clear` typed in a projectless chat clears it (it went out
 * to the agent as words). Negative control: before this change no host drew the divider (the earlier messages showed
 * as if nothing happened) and the projectless composer had no `clear` handler.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { MemoryRouter } from 'react-router';
import { VirtuosoMockContext } from 'react-virtuoso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CodeProject, CodeSession, Message } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import { t } from '../../../../src/copy/index.ts';
import { workspaceKeys } from '../../../../src/features/code/queries.ts';
import { createAgentController, type AgentController } from '../../../../src/features/code/state/agent.ts';
import { WorkspaceContext, type WorkspaceValue } from '../../../../src/features/code/state/workspace.ts';
import { AgentPanel } from '../../../../src/features/code/views/AgentPanel.tsx';
import { ChatPage } from '../../../../src/features/code/views/chats/ChatPage.tsx';
import { PhoneChat } from '../../../../src/features/code/views/phone/PhoneChat.tsx';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';
import { createFakeLayoutController, createTestServices, renderRoutes, TestProviders } from '../../shell/harness.tsx';

const markdown = {
  store: { get: () => undefined, subscribe: () => () => undefined, onStreamPublish: () => () => undefined },
  openStream: () => undefined,
  closeStream: () => undefined,
  renderMessages: () => Promise.resolve(),
} as unknown as MarkdownClient;

const CLEARED_AT = '2026-12-09T10:30:00.000Z';

const message = (id: string, role: Message['role'], content: string, createdAt: string): Message => ({
  id,
  conversationId: 's1',
  role,
  content,
  status: 'complete',
  position: 1,
  createdAt,
  ...(role === 'assistant' ? { parts: [{ type: 'text', text: content }] } : {}),
});

/** Two messages from before the clear, two after. */
const HISTORY: readonly Message[] = [
  message('u1', 'user', 'Fix the cache', '2026-12-09T10:00:00.000Z'),
  message('a1', 'assistant', 'Cache fixed.', '2026-12-09T10:01:00.000Z'),
  message('u2', 'user', 'Now the tests', '2026-12-09T11:00:00.000Z'),
  message('a2', 'assistant', 'They pass.', '2026-12-09T11:01:00.000Z'),
];

const SESSION: CodeSession = {
  id: 's1',
  projectId: 'p1',
  title: 'Cache',
  permissionMode: 'ask',
  toolHost: 'server',
  toolsets: ['files'],
  status: 'idle',
  rules: { edits: false, commands: [], tools: [] },
  messageCount: 4,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T11:01:00.000Z',
  clearedAt: CLEARED_AT,
};

const handles: ApiClientHandle[] = [];
const inProcess = (): ApiClientHandle => {
  const handle = createInProcessApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  return handle;
};

beforeEach(() => {
  // The transcript engine (Virtuoso) draws no rows for a scroller that reports no height: jsdom lays out nothing.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 4_000 });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight');
  vi.unstubAllGlobals();
  for (const handle of handles.splice(0)) handle.dispose();
});

/** A controller over a saved, cleared session (the desk's and the phone's). */
function controller(): { readonly agent: AgentController; readonly backend: CodeWorkspaceBackend } {
  const page = <T,>(data: readonly T[]) => Promise.resolve({ data, prevCursor: null, nextCursor: null });
  const api = {
    listCodeSessions: vi.fn(() => page([SESSION])),
    startCodeSession: vi.fn(),
    getCodeSession: vi.fn(() => Promise.resolve(SESSION)),
    listCodeSessionMessages: vi.fn(() => page(HISTORY)),
    updateCodeSession: vi.fn(() => Promise.resolve(SESSION)),
    actOnCodePart: vi.fn(),
    rewindCodeSession: vi.fn(),
    forkCodeSession: vi.fn(),
    sendCodeMessage: vi.fn(),
    steerCodeMessage: vi.fn(),
  };
  const backend = {
    kind: 'server',
    projectId: 'p1',
    toolHost: 'server',
    startTurn: vi.fn(),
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
  return { agent, backend };
}

function InWorkspace({
  agent,
  backend,
  children,
}: {
  readonly agent: AgentController;
  readonly backend: CodeWorkspaceBackend;
  readonly children: React.ReactNode;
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
  return <WorkspaceContext value={workspace}>{children}</WorkspaceContext>;
}

function mount(
  layout: 'expanded' | 'compact',
  body: (agent: AgentController, backend: CodeWorkspaceBackend) => React.ReactNode,
) {
  const { agent, backend } = controller();
  const handle = inProcess();
  render(
    <VirtuosoMockContext.Provider value={{ viewportHeight: 4_000, itemHeight: 100 }}>
      <TestProviders
        services={createTestServices({ api: handle.client, apiHandle: handle, markdown })}
        layout={createFakeLayoutController(layout)}
      >
        <MemoryRouter>
          <InWorkspace agent={agent} backend={backend}>
            {body(agent, backend)}
          </InWorkspace>
        </MemoryRouter>
      </TestProviders>
    </VirtuosoMockContext.Provider>,
  );
  return agent;
}

const viewEarlier = (): HTMLElement =>
  screen.getByRole('button', { name: t('code.agent.lifecycle.viewEarlier.other', { count: '2' }) });

async function expectFolded(): Promise<void> {
  await screen.findByText('They pass.', {}, { timeout: 5000 });
  // The engine shows its list once it has positioned (a moment after it mounts).
  await waitFor(() => {
    expect(screen.getByText(String(t('code.agent.lifecycle.cleared')))).toBeVisible();
  });
  // The earlier messages are kept, folded away until asked for.
  expect(screen.queryByText('Fix the cache')).toBeNull();
  fireEvent.click(viewEarlier());
  expect(await screen.findByText('Fix the cache')).toBeTruthy();
}

describe('the cleared divider in every Code transcript', () => {
  it('the desk folds the messages from before the clear behind it', async () => {
    const agent = mount('expanded', () => <AgentPanel />);
    await expectFolded();
    agent.dispose();
  });

  it('the phone folds them too', async () => {
    const agent = mount('compact', () => <PhoneChat onViewDiff={() => undefined} />);
    await expectFolded();
    agent.dispose();
  });

  it('a projectless chat folds them, and /clear typed there clears it (never sent as words)', async () => {
    const handle = inProcess();
    const chat = await handle.client.startProjectlessChat({});
    const clearCodeSession = vi.fn(() => Promise.resolve({ ...chat, clearedAt: CLEARED_AT }));
    const sendCodeMessage = vi.fn(handle.client.sendCodeMessage);
    const api = {
      ...handle.client,
      getCodeSession: () => Promise.resolve({ ...chat, clearedAt: CLEARED_AT }),
      listCodeSessionMessages: () =>
        Promise.resolve({
          data: HISTORY.map((one) => ({ ...one, conversationId: chat.id })),
          prevCursor: null,
          nextCursor: null,
        }),
      clearCodeSession,
      sendCodeMessage,
    };
    renderRoutes(
      [
        {
          path: '/',
          element: (
            <VirtuosoMockContext.Provider value={{ viewportHeight: 4_000, itemHeight: 100 }}>
              <ChatPage sessionId={chat.id} />
            </VirtuosoMockContext.Provider>
          ),
        },
      ],
      {
        services: createTestServices({ api, apiHandle: handle, markdown }),
        layout: createFakeLayoutController('expanded'),
      },
    );
    await expectFolded();
    const field = await waitFor(() => {
      const box = screen.getByRole('textbox', { name: t('code.chats.composerLabel') });
      expect(box).toBeEnabled();
      return box;
    });
    fireEvent.change(field, { target: { value: '/clear' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => {
      expect(clearCodeSession).toHaveBeenCalledWith(chat.id);
    });
    expect(sendCodeMessage).not.toHaveBeenCalled();
  });
});

describe('a projectless chat’s header', () => {
  it('has Archive and Delete (to the Trash), as a project session’s', async () => {
    const handle = inProcess();
    const chat = await handle.client.startProjectlessChat({});
    renderRoutes([{ path: '/', element: <ChatPage sessionId={chat.id} /> }], {
      services: createTestServices({ api: handle.client, apiHandle: handle, markdown }),
      layout: createFakeLayoutController('expanded'),
    });
    expect(await screen.findByRole('button', { name: t('code.agent.close.action') }, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByRole('button', { name: t('code.agent.sessions.delete') })).toBeTruthy();
  });
});
