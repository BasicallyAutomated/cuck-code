/**
 * A question card shows on the phone and is answered there (2026-12-05, the owner). The phone's timeline drew a question part as a one-line step ("Waiting"), with no
 * choices and no Send, so a chat that asked something could not go on from a phone; the desk drew the card. The
 * phone now draws the desk's own card (AgentPartView's QuestionCard) and its answer goes the desk's way
 * (AgentPartsProvider's `onAction` → the controller's `act`, which sends the answer as the person's reply).
 *
 * Over a real controller and the real PhoneChat, a saved session whose last reply waits on a question.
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
    content: '',
    status: 'complete',
    position: 2,
    createdAt: iso,
    parts: [
      {
        type: 'question',
        id: 'q1',
        question: 'Which minimap?',
        options: [
          { id: 'o1', label: 'Canvas 2D', description: null, recommended: false },
          { id: 'o2', label: 'three.js overlay', description: null, recommended: false },
        ],
        multiple: false,
        allowText: true,
        askedBy: null,
        status: 'pending',
        answer: null,
      },
    ],
  },
];

const markdown = {
  store: {
    get: () => undefined,
    subscribe: () => () => undefined,
    onStreamPublish: () => () => undefined,
  },
} as unknown as MarkdownClient;

function setup(messages: readonly Message[] = history) {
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
// No ResizeObserver here: the one chat's transcript then draws its rows whole, in a plain region (jsdom lays out
// nothing for its virtual list), as the desk's tests read it.
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  for (const handle of handles.splice(0)) handle.dispose();
});

describe('a question card on the phone', () => {
  it('draws the desk’s card with its choices, and Send answers it the desk’s way', async () => {
    const { agent, backend, startTurn } = setup();
    const act = vi.spyOn(agent, 'act');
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
    // The one chat's conversation (2026-12-11: one chat; it was the phone timeline's own).
    const transcript = await screen.findByRole('region', { name: String(t('code.agent.transcript')) });
    // The card, not a one-line step: the question, both choices and its Send.
    const entry = await waitFor(() => {
      const item = within(transcript).getByText('Which minimap?').closest('[data-ui="part-card"]');
      expect(item).not.toBeNull();
      return item as HTMLElement;
    });
    const card = within(entry);
    expect(card.getByText('Which minimap?')).toBeTruthy();
    const overlay = card.getByRole('radio', { name: 'three.js overlay' });
    expect(card.getByRole('radio', { name: 'Canvas 2D' })).toBeTruthy();
    fireEvent.click(overlay);
    fireEvent.click(card.getByRole('button', { name: String(t('ui.code.parts.question.send')) }));

    // The desk's path: the controller's `act` with the answer, sent as the person's reply.
    expect(act).toHaveBeenCalledWith({ kind: 'answer', questionId: 'q1', optionIds: ['o2'] });
    await waitFor(() => {
      expect(startTurn).toHaveBeenCalledWith(
        's1',
        expect.objectContaining({ content: 'three.js overlay' }),
        expect.any(Function),
      );
    });
    agent.dispose();
  });
});

/** A finished turn: the words, and a reply that said something. */
const answered: readonly Message[] = [
  history[0] as Message,
  {
    ...(history[1] as Message),
    content: 'Added a Canvas 2D minimap.',
    parts: [{ type: 'text', text: 'Added a Canvas 2D minimap.' }],
  },
];

describe('a reply’s rewind on the phone (one-chat step 1)', () => {
  it('offers the desk’s rewind on a finished reply and goes back through the controller', async () => {
    const { agent, backend } = setup(answered);
    const rewind = vi.spyOn(agent, 'rewind').mockResolvedValue(undefined);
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
    // The phone had no rewind before: only the desk drew it.
    fireEvent.click(await screen.findByRole('button', { name: String(t('chatSurface.rewind.action')) }));
    const dialog = await screen.findByRole('dialog', { name: String(t('chatSurface.rewind.title')) });
    expect(
      within(dialog).getByRole('radio', { name: new RegExp(String(t('chatSurface.rewind.conversation'))) }),
    ).toBeChecked();
    fireEvent.click(within(dialog).getByRole('button', { name: String(t('chatSurface.rewind.confirm')) }));
    await waitFor(() => {
      expect(rewind).toHaveBeenCalledWith('r1', 'conversation');
    });
    agent.dispose();
  });
});
