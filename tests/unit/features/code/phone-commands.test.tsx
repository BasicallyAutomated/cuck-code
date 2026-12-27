/**
 * The phone's composer runs the commands every chat runs (one-chat step 7: one command table). Its own switch knew
 * only `/compact`, `/model` and `/effort`, so `/stop` typed on a phone went out to the agent as a message; it now goes
 * through the table (src/app/chat-surface/composer/commands.ts), whose `/stop` is the composer's Stop.
 *
 * Over a real controller and the real PhoneChat, a saved session with a finished turn.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type { CodeProject, CodeSession, Message } from '../../../../src/api/contract/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import { workspaceKeys } from '../../../../src/features/code/queries.ts';
import { createAgentController, type AgentController } from '../../../../src/features/code/state/agent.ts';
import { WorkspaceContext, type WorkspaceValue } from '../../../../src/features/code/state/workspace.ts';
import { PhoneChat } from '../../../../src/features/code/views/phone/PhoneChat.tsx';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';
import { createFakeLayoutController, createTestServices, TestProviders } from '../../shell/harness.tsx';

const iso = '2026-12-09T10:00:00.000Z';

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

const history: readonly Message[] = [
  {
    id: 'u1',
    conversationId: 's1',
    role: 'user',
    content: 'Add a minimap',
    status: 'complete',
    position: 1,
    createdAt: iso,
  },
  {
    id: 'r1',
    conversationId: 's1',
    role: 'assistant',
    content: 'Added a minimap.',
    status: 'complete',
    position: 2,
    createdAt: iso,
    parts: [{ type: 'text', text: 'Added a minimap.' }],
  },
];

const markdown = {
  store: { get: () => undefined, subscribe: () => () => undefined, onStreamPublish: () => () => undefined },
} as unknown as MarkdownClient;

function controller(): { readonly agent: AgentController; readonly backend: CodeWorkspaceBackend } {
  const page = <T,>(data: readonly T[]) => Promise.resolve({ data, prevCursor: null, nextCursor: null });
  const api = {
    listCodeSessions: vi.fn(() => page([session])),
    startCodeSession: vi.fn(),
    getCodeSession: vi.fn(() => Promise.resolve(session)),
    listCodeSessionMessages: vi.fn(() => page(history)),
    updateCodeSession: vi.fn(() => Promise.resolve(session)),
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
    startTurn: vi.fn(() => ({
      docId: 'reply-2',
      done: new Promise(() => undefined),
      cancel: vi.fn(),
      detach: vi.fn(),
    })),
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

function Phone({ agent, backend }: { readonly agent: AgentController; readonly backend: CodeWorkspaceBackend }) {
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
      <PhoneChat onViewDiff={() => undefined} />
    </WorkspaceContext>
  );
}

const handles: ApiClientHandle[] = [];
beforeEach(() => {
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
  vi.unstubAllGlobals();
  for (const handle of handles.splice(0)) handle.dispose();
});

describe('commands on the phone', () => {
  it('/stop stops (the composer’s Stop), never goes to the agent as a message', async () => {
    const { agent, backend } = controller();
    const stop = vi.spyOn(agent, 'stop');
    const send = vi.spyOn(agent, 'send');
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
        layout={createFakeLayoutController('compact')}
      >
        <MemoryRouter>
          <Phone agent={agent} backend={backend} />
        </MemoryRouter>
      </TestProviders>,
    );
    const field = await waitFor(() => {
      const box = screen.getByRole('textbox');
      expect(box).toBeEnabled();
      return box;
    });
    fireEvent.change(field, { target: { value: '/stop' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    expect(field).toHaveValue('');
    agent.dispose();
  });

  it('/mode, /plan and /checkpoint rewind do what they do on the desk (the phone sent them as text)', async () => {
    const { agent, backend } = controller();
    const setMode = vi.spyOn(agent, 'setMode').mockResolvedValue(undefined);
    const rewind = vi.spyOn(agent, 'rewind').mockResolvedValue(undefined);
    const send = vi.spyOn(agent, 'send');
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
        layout={createFakeLayoutController('compact')}
      >
        <MemoryRouter>
          <Phone agent={agent} backend={backend} />
        </MemoryRouter>
      </TestProviders>,
    );
    const field = await waitFor(() => {
      const box = screen.getByRole('textbox');
      expect(box).toBeEnabled();
      return box;
    });
    const type = (text: string): void => {
      fireEvent.change(field, { target: { value: text } });
      fireEvent.keyDown(field, { key: 'Enter' });
    };
    type('/mode acceptEdits');
    expect(setMode).toHaveBeenLastCalledWith('acceptEdits');
    type('/plan a minimap');
    expect(setMode).toHaveBeenLastCalledWith('plan');
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('a minimap');
    });
    send.mockClear();
    // The last finished reply with a checkpoint: none here, so /checkpoint rewind goes as words (as on the desk).
    type('/checkpoint rewind');
    expect(rewind).not.toHaveBeenCalled();
    expect(send.mock.calls.map(([text]) => text)).toEqual(['/checkpoint rewind']);
    expect(send).not.toHaveBeenCalledWith('/mode acceptEdits');
    agent.dispose();
  });
});
