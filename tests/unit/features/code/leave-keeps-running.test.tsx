/**
 * 2026-11-25, on apphost. A view that goes away (navigation: its controller is disposed, as WorkspaceView's and the chats
 * page's are) only stops following the reply: no stop is sent, the turn runs on, and the view that comes back
 * re-attaches to it and shows the rest. Only Stop stops it. The model and effort picked for a session come back with
 * it (a remount, a fresh controller); a new session starts from the defaults. At the desk (AgentPanel) and on the
 * phone (PhoneChat), each over a real controller against a fake engine that keeps a turn running across requests.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type {
  CodeEffort,
  CodeProject,
  CodeSession,
  CursorPage,
  Message,
  StreamLifecycleEvent,
  StreamOutcome,
} from '../../../../src/api/contract/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import { t } from '../../../../src/copy/index.ts';
import { workspaceKeys } from '../../../../src/features/code/queries.ts';
import { createAgentController, type AgentController } from '../../../../src/features/code/state/agent.ts';
import { WorkspaceContext, type WorkspaceValue } from '../../../../src/features/code/state/workspace.ts';
import { AgentPanel } from '../../../../src/features/code/views/AgentPanel.tsx';
import { PhoneChat } from '../../../../src/features/code/views/phone/PhoneChat.tsx';
import type { CodeWorkspaceBackend, WorkspaceAgentTurn } from '@cuckcode/ui/code';
import { createFakeLayoutController, createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  localStorage.clear();
  for (const handle of handles.splice(0)) handle.dispose();
});

const iso = '2026-11-25T06:10:00.000Z';

/**
 * The engine, as the server is since A2.3: a turn runs on the server, a request only watches it. One session; a send
 * starts the turn, a request naming the running reply's id follows it again (from its first event), leaving drops a
 * follower, and only `cancel` ends the turn early.
 */
function fakeEngine(options: { readonly holdsChoice?: boolean } = {}) {
  /** The server's copy of each session's model and effort (a server new enough to keep them). */
  const choices = new Map<string, { modelId: string | null; effort: CodeEffort | null }>();
  const saved: Message[] = [];
  let sessions = 1;
  let turn: { replyId: string; asked: string; content: string; ended: boolean } | null = null;
  const followers = new Set<{
    onEvent: (event: StreamLifecycleEvent) => void;
    resolve: (outcome: StreamOutcome) => void;
  }>();
  const cancelled = vi.fn();
  const session = (id = 's1'): CodeSession => ({
    id,
    projectId: 'p1',
    title: 'Fix the cache',
    permissionMode: 'ask',
    toolHost: 'server',
    toolsets: ['files', 'commands', 'git', 'tests'],
    status: turn !== null && !turn.ended && id === 's1' ? 'running' : 'idle',
    rules: { edits: false, commands: [], tools: [] },
    messageCount: saved.length,
    createdAt: iso,
    updatedAt: iso,
    ...(turn !== null && !turn.ended && id === 's1' ? { answeringReplyId: turn.replyId } : {}),
    ...(options.holdsChoice === true ? (choices.get(id) ?? { modelId: null, effort: null }) : {}),
  });
  const reply = (status: Message['status']): Message => ({
    id: turn?.replyId ?? '',
    clientMessageId: turn?.replyId ?? '',
    replyId: turn?.replyId ?? '',
    conversationId: 's1',
    role: 'assistant',
    content: turn?.content ?? '',
    status,
    position: saved.length + 2,
    createdAt: iso,
    parts: [],
  });
  const page = (data: readonly unknown[]): CursorPage<never> =>
    ({ data, prevCursor: null, nextCursor: null }) as unknown as CursorPage<never>;
  const history = (): Message[] =>
    turn === null || turn.ended
      ? saved
      : [
          ...saved,
          {
            id: 't1:in',
            conversationId: 's1',
            role: 'user',
            content: turn.asked,
            status: 'complete',
            position: saved.length + 1,
            createdAt: iso,
          },
          reply('streaming'),
        ];
  const end = (status: 'complete' | 'stopped'): void => {
    if (turn === null) return;
    turn.ended = true;
    const message = reply(status);
    saved.push(
      {
        id: 't1:in',
        conversationId: 's1',
        role: 'user',
        content: turn.asked,
        status: 'complete',
        position: saved.length + 1,
        createdAt: iso,
      },
      message,
    );
    for (const follower of [...followers]) {
      follower.onEvent({ type: status === 'complete' ? 'message.completed' : 'message.stopped', message });
      follower.resolve(
        status === 'complete' ? { kind: 'completed', message } : { kind: 'stopped', message: { ...message } },
      );
    }
    followers.clear();
  };
  const api = {
    listCodeSessions: vi.fn(() => Promise.resolve(page([session()]))),
    startCodeSession: vi.fn(() => Promise.resolve(session(`s${String(++sessions)}`))),
    getCodeSession: vi.fn((id: string) => Promise.resolve(session(id))),
    listCodeSessionMessages: vi.fn((id: string) => Promise.resolve(page(id === 's1' ? history() : []))),
    updateCodeSession: vi.fn(
      (id: string, patch: { readonly modelId?: string | null; readonly effort?: CodeEffort | null }) => {
        const held = choices.get(id) ?? { modelId: null, effort: null };
        choices.set(id, {
          modelId: patch.modelId === undefined ? held.modelId : patch.modelId,
          effort: patch.effort === undefined ? held.effort : patch.effort,
        });
        return Promise.resolve(session(id));
      },
    ),
    actOnCodePart: vi.fn(),
    rewindCodeSession: vi.fn(),
    forkCodeSession: vi.fn(),
    sendCodeMessage: vi.fn(),
    steerCodeMessage: vi.fn(),
  };
  const startTurn = vi.fn(
    (
      _sessionId: string,
      request: { readonly assistantClientMessageId: string; readonly content: string },
      onEvent: (event: StreamLifecycleEvent) => void,
    ): WorkspaceAgentTurn => {
      turn ??= { replyId: request.assistantClientMessageId, asked: request.content, content: '', ended: false };
      let resolve: (outcome: StreamOutcome) => void = () => undefined;
      const done = new Promise<StreamOutcome>((settle) => {
        resolve = settle;
      });
      const follower = { onEvent, resolve };
      followers.add(follower);
      // A new follower (a send or a re-attach) hears the reply from its first event.
      queueMicrotask(() => {
        onEvent({ type: 'message.created', message: reply('streaming') });
      });
      return {
        docId: request.assistantClientMessageId,
        done,
        cancel: () => {
          cancelled();
          end('stopped');
        },
        detach: () => {
          followers.delete(follower);
          resolve({
            kind: 'error',
            error: { code: 'cancelled', message: '', retryable: false, requestId: '' },
            partial: null,
          });
        },
      };
    },
  );
  const backend = {
    kind: 'server',
    projectId: 'p1',
    toolHost: 'server',
    startTurn,
    commandOutput: () => null,
    hostPermissions: null,
    restoreCheckpoint: null,
  } as unknown as CodeWorkspaceBackend;
  return {
    api,
    backend,
    startTurn,
    cancelled,
    /** The model writes while nobody may be watching. */
    write: (text: string) => {
      if (turn !== null) turn.content += text;
    },
    finish: () => {
      end('complete');
    },
    running: () => turn !== null && !turn.ended,
  };
}

type Engine = ReturnType<typeof fakeEngine>;

const controllerFor = (engine: Engine): AgentController =>
  createAgentController({
    api: engine.api,
    backend: engine.backend,
    markdown: { openStream: vi.fn(), closeStream: vi.fn(), renderMessages: vi.fn(() => Promise.resolve()) },
    switches: codeWorkspaceSwitches('web'),
    permissionMode: 'ask',
  });

/** As WorkspaceView: one controller per mount, started on mount and disposed when the view goes. */
function SessionView({ engine, phone }: { readonly engine: Engine; readonly phone: boolean }) {
  const [agent] = useState(() => controllerFor(engine));
  useEffect(() => {
    void agent.start();
    return () => {
      agent.dispose();
    };
  }, [agent]);
  const workspace = {
    project: { id: 'p1', name: 'Shop' } as unknown as CodeProject,
    backend: engine.backend,
    switches: codeWorkspaceSwitches('web'),
    keys: workspaceKeys('p1', 'server'),
    agent,
    editor: { entries: [] },
    refresh: vi.fn(),
    openFile: () => undefined,
  } as unknown as WorkspaceValue;
  return (
    <WorkspaceContext value={workspace}>
      {phone ? <PhoneChat onViewDiff={() => undefined} /> : <AgentPanel />}
    </WorkspaceContext>
  );
}

function mount(engine: Engine, phone: boolean) {
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  const services = createTestServices({
    api: handle.client,
    apiHandle: handle,
    markdown: { store: { get: () => undefined, subscribe: () => () => undefined } } as unknown as MarkdownClient,
  });
  let shown = true;
  const tree = (visible: boolean) => (
    <TestProviders services={services} layout={createFakeLayoutController(phone ? 'compact' : 'expanded')}>
      <MemoryRouter>{visible ? <SessionView engine={engine} phone={phone} /> : <p>Elsewhere</p>}</MemoryRouter>
    </TestProviders>
  );
  const view = render(tree(true));
  return {
    handle,
    /** Navigates away (the view unmounts) or back (a new view mounts). */
    show(visible: boolean) {
      shown = visible;
      view.rerender(tree(shown));
    },
  };
}

const composer = () => screen.getByRole('textbox');

async function send(text: string): Promise<void> {
  const box = await waitFor(() => {
    const found = composer();
    expect(found).toBeEnabled();
    return found;
  });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: 'Enter' });
}

describe.each([
  ['the desk', false],
  ['the phone', true],
] as const)('leaving a reply at %s', (_name, phone) => {
  it('leaving sends no stop and the turn runs on; coming back shows the rest of the reply', async () => {
    const engine = fakeEngine();
    const view = mount(engine, phone);
    await send('Fix the cache');
    await waitFor(() => {
      expect(engine.startTurn).toHaveBeenCalledTimes(1);
    });
    engine.write('Reading the cache. ');
    // Navigate away while it answers.
    view.show(false);
    expect(engine.cancelled).not.toHaveBeenCalled();
    expect(engine.running()).toBe(true);
    // It goes on writing while nobody watches.
    engine.write('Fixed the eviction.');
    view.show(true);
    // The new view re-attaches to the running reply by its id (no new turn, nothing sent again).
    await waitFor(() => {
      expect(engine.startTurn).toHaveBeenCalledTimes(2);
    });
    expect(engine.startTurn.mock.calls[1]?.[1]).toMatchObject({ content: '' });
    expect(await screen.findByText('Reading the cache. Fixed the eviction.')).toBeInTheDocument();
    act(() => {
      engine.write(' Tests pass.');
      engine.finish();
    });
    expect(await screen.findByText('Reading the cache. Fixed the eviction. Tests pass.')).toBeInTheDocument();
    expect(engine.cancelled).not.toHaveBeenCalled();
  });

  it('negative control: Stop sends the stop', async () => {
    const engine = fakeEngine();
    mount(engine, phone);
    await send('Fix the cache');
    const stop = await screen.findByRole('button', { name: new RegExp(t('ui.chat.sendSlot.stop')) });
    act(() => {
      stop.click();
    });
    expect(engine.cancelled).toHaveBeenCalledTimes(1);
    expect(engine.running()).toBe(false);
  });
});

describe('the session’s model and effort', () => {
  it('come back after leaving and with a fresh controller; a new session starts from the defaults', async () => {
    const engine = fakeEngine();
    const first = controllerFor(engine);
    await first.start();
    expect(first.state().choice).toEqual({ modelId: null, effort: null });
    first.setChoice({ modelId: 'anthropic/claude-opus-5-5' });
    first.setChoice({ effort: 'high' });
    first.dispose();
    // Remounted (the same controller started again, as Strict Mode does) and a new view's controller.
    await first.start();
    expect(first.state().choice).toEqual({ modelId: 'anthropic/claude-opus-5-5', effort: 'high' });
    const second = controllerFor(engine);
    await second.start();
    expect(second.state().choice).toEqual({ modelId: 'anthropic/claude-opus-5-5', effort: 'high' });
    // A new session: the defaults, and the first session keeps its own.
    await second.newSession();
    expect(second.state().session?.id).toBe('s2');
    expect(second.state().choice).toEqual({ modelId: null, effort: null });
    await second.open('s1');
    expect(second.state().choice).toEqual({ modelId: 'anthropic/claude-opus-5-5', effort: 'high' });
    second.dispose();
    first.dispose();
  });

  it.each([
    ['the desk', false],
    ['the phone', true],
  ] as const)('show in the options menu at %s after leaving and coming back', async (_name, phone) => {
    const engine = fakeEngine();
    const view = mount(engine, phone);
    const models = await view.handle.client.listModels();
    const picked = models.models[0];
    expect(picked).toBeDefined();
    const id = picked?.id ?? '';
    const name = picked?.name ?? '';
    // The trigger names the model (and, once anything is off its default, says so after it).
    const trigger = (model: string) =>
      screen.findByRole('button', {
        name: (accessible) => accessible.startsWith(t('ui.composerMenu.triggerWithModel', { model })),
      });
    // Defaults first: Auto (the session's routing is on).
    expect(await trigger(t('code.agent.options.automatic'))).toBeInTheDocument();
    // Picked from another view of the same session (the phone's sheet, the desk's menu, /model).
    const picker = controllerFor(engine);
    await picker.start();
    picker.setChoice({ modelId: id, effort: 'max' });
    picker.dispose();
    view.show(false);
    view.show(true);
    expect(await trigger(name)).toBeInTheDocument();
  });
});

describe('the choice on the server (every device)', () => {
  it('a fresh controller with nothing on the device gets the choice from the session', async () => {
    const engine = fakeEngine({ holdsChoice: true });
    const a = controllerFor(engine);
    await a.start();
    a.setChoice({ modelId: 'auto' });
    a.setChoice({ effort: 'high' });
    await waitFor(() => {
      expect(engine.api.updateCodeSession).toHaveBeenLastCalledWith('s1', { effort: 'high' });
    });
    a.dispose();
    // Another device: nothing kept locally.
    localStorage.clear();
    const b = controllerFor(engine);
    await b.start();
    expect(b.state().choice).toEqual({ modelId: 'auto', effort: 'high' });
    // A new session: the defaults.
    await b.newSession();
    expect(b.state().choice).toEqual({ modelId: null, effort: null });
    b.dispose();
  });

  it('an older server (no field): the device keeps it, and nothing is sent', async () => {
    const engine = fakeEngine();
    const a = controllerFor(engine);
    await a.start();
    a.setChoice({ modelId: 'auto', effort: 'low' });
    a.dispose();
    expect(engine.api.updateCodeSession).not.toHaveBeenCalled();
    const b = controllerFor(engine);
    await b.start();
    expect(b.state().choice).toEqual({ modelId: 'auto', effort: 'low' });
    // Negative control: with the device cleared there is nothing to come back.
    localStorage.clear();
    const c = controllerFor(engine);
    await c.start();
    expect(c.state().choice).toEqual({ modelId: null, effort: null });
    b.dispose();
    c.dispose();
  });
});
