/**
 * A long coding session in the Code tab (2026-11-29: 1,715 turns, the newest 100 sent and drawn whole on each open,
 * 868 tool cards among them). Over a real controller and the real AgentPanel against a fake engine that pages its
 * history as the server does (src/api/contract/code.ts › listCodeSessionMessages):
 *
 *  - the panel shows the newest question and answer first (`FIRST_PAGE`), fills in the ones before them by itself up to
 *    `HISTORY_LIMIT` (`FILL_PAGES`), reads older pages only when asked (`loadOlder`), and nothing again
 *    while the session sits idle;
 *  - with 100 turns loaded it mounts a bounded number of rows (AgentTranscript renders those near the view), and no
 *    finished reply mounts its tool cards: they are one row ("144 tool calls: …") that opens 50 at a time;
 *  - a card whose arguments are a preview (`clipped`) reads the reply whole when opened and shows all of it;
 *  - a change of the workspace around the chat (another agent's edit brings diagnostics, a terminal, a tab) draws no
 *    row of the transcript again (2026-11-30, the owner's freezes every 10-15 s while agents worked in the project).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { MemoryRouter } from 'react-router';
import { VirtuosoMockContext } from 'react-virtuoso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** How often a reply's body was drawn (each transcript row that re-renders draws it once). */
const replyDraws = vi.hoisted(() => ({ count: 0 }));
// The one chat's reply (the shared ReplyTools, through ../chats/one-chat-canvas.tsx): every chat draws its replies with it.
vi.mock('../../../../src/app/message-parts/ReplyFlow.tsx', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../../src/app/message-parts/ReplyFlow.tsx')>();
  return {
    ...original,
    ReplyTools: (props: Parameters<typeof original.ReplyTools>[0]) => {
      replyDraws.count += 1;
      return original.ReplyTools(props);
    },
  };
});
import { createInProcessApiClient, type ApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type {
  CodeProject,
  CodeSession,
  CursorPage,
  Message,
  MessagePart,
  PageQuery,
} from '../../../../src/api/contract/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import { t } from '../../../../src/copy/index.ts';
import { workspaceKeys } from '../../../../src/features/code/queries.ts';
import {
  createAgentController,
  FILL_PAGES,
  FIRST_PAGE,
  HISTORY_LIMIT,
  type AgentController,
} from '../../../../src/features/code/state/agent.ts';
import { WorkspaceContext, type WorkspaceValue } from '../../../../src/features/code/state/workspace.ts';
import { AgentPanel } from '../../../../src/features/code/views/AgentPanel.tsx';
import { GROUP_STEP } from '../../../../src/features/code/views/status/ReplyTools.tsx';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';
import { createFakeLayoutController, createTestServices, TestProviders } from '../../shell/harness.tsx';

const TURNS = 1_715;
/** The viewport and row heights Virtuoso is told in jsdom (VirtuosoMockContext). */
const VIEWPORT_PX = 900;
const ROW_PX = 120;
const HUGE_CALLS = 144;
const iso = '2026-11-29T05:30:00.000Z';
/** The preview a page carries of a long argument, and the whole argument the reply holds. */
const PREVIEW = '{"file_path":"src/render/node.py","content":"a"';
const WHOLE = `{"file_path":"src/render/node.py","content":"${'a'.repeat(8_000)}"}`;

/** Turn `i`'s reply: every 25th (and the newest) makes 144 calls, the rest 3; a Write's arguments are a preview. */
function reply(i: number, whole: boolean): Message {
  const calls = i % 25 === 24 || i === TURNS - 1 ? HUGE_CALLS : 3;
  const parts: MessagePart[] = [];
  for (let n = 0; n < calls; n += 1) {
    const id = `call-${String(i)}-${String(n)}`;
    const write = n === 0;
    parts.push({
      type: 'tool_call',
      id,
      name: write ? 'Write' : 'Bash',
      input: write ? (whole ? WHOLE : PREVIEW) : '{"command":"ls"}',
      ...(write && !whole ? { clipped: WHOLE.length } : {}),
    });
    parts.push({ type: 'tool_result', toolCallId: id, output: 'ok', isError: false });
  }
  return {
    id: `turn-${String(i)}`,
    conversationId: 's1',
    role: 'assistant',
    content: `Reply ${String(i)}`,
    status: 'complete',
    position: i * 2 + 2,
    createdAt: iso,
    parts,
  };
}

const words = (i: number): Message => ({
  id: `turn-${String(i)}:in`,
  conversationId: 's1',
  role: 'user',
  content: `Ask ${String(i)}`,
  status: 'complete',
  position: i * 2 + 1,
  createdAt: iso,
});

/** The engine: the session's history a page at a time, newest first, `before` a turn index (the cursor). */
function fakeEngine() {
  const session: CodeSession = {
    id: 's1',
    projectId: 'p1',
    title: 'Sampleshop render nodes',
    permissionMode: 'ask',
    toolHost: 'server',
    toolsets: ['files', 'commands', 'git', 'tests'],
    status: 'idle',
    rules: { edits: false, commands: [], tools: [] },
    messageCount: TURNS * 2,
    createdAt: iso,
    updatedAt: iso,
  };
  const listCodeSessionMessages = vi.fn((_id: string, query: PageQuery): Promise<CursorPage<Message>> => {
    const end = query.before === undefined ? TURNS : Number(query.before);
    const start = Math.max(0, end - Math.ceil(query.limit / 2));
    const data: Message[] = [];
    for (let i = start; i < end; i += 1) data.push(words(i), reply(i, false));
    return Promise.resolve({ data, prevCursor: start === 0 ? null : String(start), nextCursor: null });
  });
  const api = {
    listCodeSessions: vi.fn(() => Promise.resolve({ data: [session], prevCursor: null, nextCursor: null })),
    startCodeSession: vi.fn(),
    getCodeSession: vi.fn(() => Promise.resolve(session)),
    listCodeSessionMessages,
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
    startTurn: vi.fn(),
    commandOutput: () => null,
    hostPermissions: null,
    restoreCheckpoint: null,
  } as unknown as CodeWorkspaceBackend;
  return { api, backend };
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

const handles: ApiClientHandle[] = [];
beforeEach(() => {
  // What AgentTranscript's virtualization (react-virtuoso) needs from a browser, which jsdom does not have.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
  Object.defineProperty(HTMLElement.prototype, 'scrollBy', {
    configurable: true,
    value(this: HTMLElement, options: ScrollToOptions) {
      this.scrollTop += options.top ?? 0;
    },
  });
  // The long transcript runs on the one engine (TranscriptFeed): its scroller needs a height before it renders rows,
  // and it scrolls with scrollTo (jsdom lays out nothing and has neither).
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => VIEWPORT_PX });
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
    configurable: true,
    value(this: HTMLElement, options: ScrollToOptions) {
      this.scrollTop = options.top ?? this.scrollTop;
    },
  });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollBy');
  Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight');
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo');
  for (const handle of handles.splice(0)) handle.dispose();
});

/** Replaces the workspace's value with a new one of the same fields but `problems` (what a diagnostic does). */
const workspaceChange: { current: (() => void) | null } = { current: null };

function Panel({ agent, engine }: { readonly agent: AgentController; readonly engine: Engine }) {
  useEffect(() => {
    void agent.start();
  }, [agent]);
  const [workspace, setWorkspace] = useState(
    () =>
      ({
        project: { id: 'p1', name: 'Sampleshop' } as unknown as CodeProject,
        backend: engine.backend,
        switches: codeWorkspaceSwitches('web'),
        keys: workspaceKeys('p1', 'server'),
        agent,
        editor: { entries: [] },
        refresh: vi.fn(),
        openFile: () => undefined,
      }) as unknown as WorkspaceValue,
  );
  useEffect(() => {
    workspaceChange.current = () => {
      setWorkspace((current) => ({ ...current, problems: { diagnostics: [] } }) as unknown as WorkspaceValue);
    };
    return () => {
      workspaceChange.current = null;
    };
  }, []);
  return (
    <WorkspaceContext value={workspace}>
      <AgentPanel />
    </WorkspaceContext>
  );
}

function mount(engine: Engine, agent: AgentController, getWhole: ApiClient['getCodeSessionMessage']) {
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  // The page's own reads go to the mock backend; the whole reply comes from the test's engine.
  const api = new Proxy(handle.client, {
    get: (target, property, receiver) =>
      property === 'getCodeSessionMessage' ? getWhole : (Reflect.get(target, property, receiver) as unknown),
  });
  const services = createTestServices({
    api,
    apiHandle: handle,
    markdown: { store: { get: () => undefined, subscribe: () => () => undefined } } as unknown as MarkdownClient,
  });
  return render(
    <VirtuosoMockContext.Provider value={{ viewportHeight: VIEWPORT_PX, itemHeight: ROW_PX }}>
      <TestProviders services={services} layout={createFakeLayoutController('expanded')}>
        <MemoryRouter>
          <Panel agent={agent} engine={engine} />
        </MemoryRouter>
      </TestProviders>
    </VirtuosoMockContext.Provider>,
  );
}

const transcript = () => screen.getByRole('region', { name: String(t('code.agent.transcript')) });

/** The view at the end of `rows` rows, as the browser leaves it after landing (jsdom scrolls nothing by itself). */
function toEnd(rows: number): void {
  const region = transcript();
  act(() => {
    region.scrollTop = rows * ROW_PX - VIEWPORT_PX;
    fireEvent.scroll(region);
  });
}

describe('a long session in the Code tab', () => {
  it('shows the newest turn first, fills up to one page by itself, older pages only when asked, and nothing while idle', async () => {
    const engine = fakeEngine();
    const agent = controllerFor(engine);
    const shown: number[] = [];
    agent.subscribe(() => {
      const { status, messages } = agent.state();
      if (status === 'ready' && shown.at(-1) !== messages.length) shown.push(messages.length);
    });
    await agent.start();
    await waitFor(() => {
      expect(agent.state().messages).toHaveLength(HISTORY_LIMIT);
    });
    expect(shown).toEqual([FIRST_PAGE, FIRST_PAGE + 8, HISTORY_LIMIT]);
    const opened = 1 + FILL_PAGES.length;
    expect(engine.api.listCodeSessionMessages).toHaveBeenCalledTimes(opened);
    expect(engine.api.listCodeSessionMessages.mock.calls[0]?.[1]).toEqual({ limit: FIRST_PAGE });
    expect(agent.state().messages.at(-1)?.id).toBe(`turn-${String(TURNS - 1)}`);
    const older = agent.state().older;
    expect(older).not.toBeNull();

    await agent.loadOlder();
    expect(engine.api.listCodeSessionMessages.mock.calls[opened]?.[1]).toEqual({ limit: HISTORY_LIMIT, before: older });
    expect(agent.state().messages).toHaveLength(HISTORY_LIMIT * 2);
    // The older page goes before, in order; the newest stays last.
    expect(agent.state().messages[0]?.id).toBe(`turn-${String(TURNS - HISTORY_LIMIT)}:in`);
    expect(agent.state().messages.at(-1)?.id).toBe(`turn-${String(TURNS - 1)}`);
    expect(agent.state().messages.map((message) => message.position)).toEqual(
      agent.state().messages.map((_, i) => (TURNS - HISTORY_LIMIT) * 2 + 1 + i),
    );

    // Idle: nothing reads the history again by itself.
    vi.useFakeTimers();
    try {
      await vi.advanceTimersByTimeAsync(5 * 60_000);
    } finally {
      vi.useRealTimers();
    }
    expect(engine.api.listCodeSessionMessages).toHaveBeenCalledTimes(opened + 1);
    agent.dispose();
  });

  it('mounts a bounded number of rows with 100 turns loaded, and no finished reply mounts its tool cards', async () => {
    const engine = fakeEngine();
    const agent = controllerFor(engine);
    const getWhole = vi.fn((_session: string, id: string) =>
      Promise.resolve(reply(Number(id.slice('turn-'.length)), true)),
    );
    const view = mount(engine, agent, getWhole);
    await waitFor(() => {
      expect(agent.state().status).toBe('ready');
      expect(agent.state().messages).toHaveLength(HISTORY_LIMIT);
    });
    for (let page = 0; page < 4; page += 1) await act(() => agent.loadOlder());
    expect(agent.state().messages).toHaveLength(200);
    toEnd(agent.state().messages.length);
    const frames = await waitFor(() => {
      const mounted = view.container.querySelectorAll('[data-ui="message-frame"]');
      expect(mounted.length).toBeGreaterThan(0);
      return mounted;
    });
    // A viewport of rows and its overscan, never the 200 messages (868 tool calls) loaded.
    expect(frames.length).toBeLessThan(40);
    expect(view.container.querySelectorAll('[data-ui="tool-call-card"]')).toHaveLength(0);

    // The newest reply's 144 calls: one row that opens 50 at a time.
    const group = await screen.findByRole('button', {
      name: new RegExp(`^${String(t('code.agent.toolGroup.show.other', { count: '144', names: '.*' }))}$`),
    });
    fireEvent.click(group);
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-ui="tool-call-card"]')).toHaveLength(GROUP_STEP);
    });
    fireEvent.click(
      screen.getByRole('button', { name: String(t('code.agent.toolGroup.more.other', { count: String(GROUP_STEP) })) }),
    );
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-ui="tool-call-card"]')).toHaveLength(GROUP_STEP * 2);
    });

    // Its first call's arguments are a preview: opened, the reply is read whole and shown.
    expect(getWhole).not.toHaveBeenCalled();
    const first = view.container.querySelector('[data-ui="tool-call-card"]');
    if (!(first instanceof HTMLElement)) throw new Error('no tool card');
    fireEvent.click(within(first).getByRole('button'));
    await waitFor(() => {
      expect(getWhole).toHaveBeenCalledWith('s1', `turn-${String(TURNS - 1)}`, expect.anything());
    });
    await waitFor(() => {
      expect(first.textContent).toContain('a'.repeat(200));
    });
    agent.dispose();
  });

  it('draws no transcript row again when the workspace around the chat changes', async () => {
    const engine = fakeEngine();
    const agent = controllerFor(engine);
    const view = mount(engine, agent, vi.fn());
    await waitFor(() => {
      expect(agent.state().status).toBe('ready');
    });
    toEnd(agent.state().messages.length);
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-ui="message-frame"]').length).toBeGreaterThan(0);
    });
    const before = replyDraws.count;
    expect(before).toBeGreaterThan(0);
    for (let change = 0; change < 3; change += 1) act(() => workspaceChange.current?.());
    expect(replyDraws.count).toBe(before);
    agent.dispose();
  });
});
