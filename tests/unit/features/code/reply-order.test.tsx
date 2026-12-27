/**
 * A running reply in the Code tab reads in the order it happened (2026-11-29, the owner). Over a real controller and the real AgentPanel: a turn's events arrive as the server sends
 * them (src/api/contract/stream.ts: reasoning, a call and its result, more reasoning, a stretch of words, another call,
 * more words), and the transcript draws them in that order, reasoning apart wherever something came between; once the
 * reply ends, the same order (its calls folded into one row).
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { MemoryRouter } from 'react-router';
import { VirtuosoMockContext } from 'react-virtuoso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type {
  CodeProject,
  CodeSession,
  Message,
  MessagePart,
  StreamLifecycleEvent,
  StreamOutcome,
} from '../../../../src/api/contract/index.ts';
import type { MarkdownClient, RenderedMessage } from '../../../../src/app/markdown/index.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import { t } from '../../../../src/copy/index.ts';
import { workspaceKeys } from '../../../../src/features/code/queries.ts';
import { createAgentController, type AgentController } from '../../../../src/features/code/state/agent.ts';
import { WorkspaceContext, type WorkspaceValue } from '../../../../src/features/code/state/workspace.ts';
import { AgentPanel } from '../../../../src/features/code/views/AgentPanel.tsx';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';
import { createFakeLayoutController, createTestServices, TestProviders } from '../../shell/harness.tsx';

const iso = '2026-11-29T05:30:00.000Z';
const FIRST_WORDS = 'The port is 3000.';
const LAST_WORDS = 'It answers.';

/** The reply's parts in the order the server sends them (index = place in the reply). */
const PARTS: readonly MessagePart[] = [
  { type: 'thinking', text: 'Read the config first.', durationMs: 900 },
  { type: 'tool_call', id: 'tu-1', name: 'Read', input: '{"target":"app.json"}' },
  { type: 'tool_result', toolCallId: 'tu-1', output: '{"target":"app.json"}', isError: false },
  { type: 'thinking', text: 'It names port 3000.', durationMs: 400 },
  { type: 'text', text: FIRST_WORDS },
  { type: 'tool_call', id: 'tu-2', name: 'Bash', input: '{"target":"curl localhost:3000"}' },
  { type: 'tool_result', toolCallId: 'tu-2', output: '{"target":"curl localhost:3000"}', isError: false },
  { type: 'text', text: `\n\n${LAST_WORDS}` },
];

const session: CodeSession = {
  id: 's1',
  projectId: 'p1',
  title: 'Is it up?',
  permissionMode: 'ask',
  toolHost: 'server',
  toolsets: ['files', 'commands', 'git', 'tests'],
  status: 'idle',
  rules: { edits: false, commands: [], tools: [] },
  messageCount: 0,
  createdAt: iso,
  updatedAt: iso,
};

/** What the markdown pipeline has rendered of each document: a stretch's words (or, for a page that reads one
 * document per reply, all of them). */
function markdownOf(docs: () => ReadonlyMap<string, string>): MarkdownClient {
  const rendered = (key: string, text: string): RenderedMessage => ({
    key,
    status: 'plain',
    rev: 1,
    blocks: [],
    plainText: text,
    streaming: false,
  });
  // One object per document's text (a store hands the same snapshot until it changes).
  const made = new Map<string, RenderedMessage>();
  return {
    store: {
      get: (key: string) => {
        const text = docs().get(key);
        if (text === undefined) return undefined;
        const known = made.get(key);
        if (known?.plainText === text) return known;
        const next = rendered(key, text);
        made.set(key, next);
        return next;
      },
      subscribe: () => () => undefined,
      onStreamPublish: () => () => undefined,
    },
  } as unknown as MarkdownClient;
}

function engine() {
  let emit: ((event: StreamLifecycleEvent) => void) | null = null;
  let assistantKey = '';
  const api = {
    listCodeSessions: vi.fn(() => Promise.resolve({ data: [session], prevCursor: null, nextCursor: null })),
    startCodeSession: vi.fn(),
    getCodeSession: vi.fn(() => Promise.resolve(session)),
    listCodeSessionMessages: vi.fn(() => Promise.resolve({ data: [], prevCursor: null, nextCursor: null })),
    updateCodeSession: vi.fn(() => Promise.resolve(session)),
    actOnCodePart: vi.fn(),
    rewindCodeSession: vi.fn(),
    forkCodeSession: vi.fn(),
    sendCodeMessage: vi.fn(),
    steerCodeMessage: vi.fn(),
  };
  let finish: (outcome: StreamOutcome) => void = () => undefined;
  const backend = {
    kind: 'server',
    projectId: 'p1',
    toolHost: 'server',
    startTurn: vi.fn((_id: string, request: { readonly assistantClientMessageId: string }, onEvent: typeof emit) => {
      emit = onEvent;
      assistantKey = request.assistantClientMessageId;
      return {
        docId: assistantKey,
        done: new Promise<StreamOutcome>((resolve) => {
          finish = resolve;
        }),
        cancel: vi.fn(),
        detach: vi.fn(),
      };
    }),
    commandOutput: () => null,
    hostPermissions: null,
    restoreCheckpoint: null,
  } as unknown as CodeWorkspaceBackend;
  const head: Message = {
    id: 'reply-1',
    conversationId: 's1',
    role: 'assistant',
    content: '',
    status: 'streaming',
    position: 2,
    createdAt: iso,
    parts: [],
  };
  return {
    api,
    backend,
    key: () => assistantKey,
    /** The reply's events up to its last stretch of words, which is still being written (sent empty). */
    stream: () => {
      const send = (event: StreamLifecycleEvent) => {
        emit?.(event);
      };
      send({ type: 'message.created', message: head });
      PARTS.forEach((part, index) => {
        // A stretch of words is sent empty where it begins, then whole once something follows it.
        if (part.type === 'text')
          send({ type: 'message.part', messageId: 'reply-1', index, part: { type: 'text', text: '' } });
        if (part.type !== 'text' || index < PARTS.length - 1)
          send({ type: 'message.part', messageId: 'reply-1', index, part });
      });
    },
    complete: () => {
      finish({
        kind: 'completed',
        message: { ...head, status: 'complete', content: `${FIRST_WORDS}\n\n${LAST_WORDS}`, parts: PARTS },
      });
    },
  };
}

type Engine = ReturnType<typeof engine>;

const handles: ApiClientHandle[] = [];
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
  localStorage.clear();
  vi.unstubAllGlobals();
  for (const handle of handles.splice(0)) handle.dispose();
});

function Panel({ agent, fake }: { readonly agent: AgentController; readonly fake: Engine }) {
  useEffect(() => {
    void agent.start();
  }, [agent]);
  const [workspace] = useState(
    () =>
      ({
        project: { id: 'p1', name: 'App' } as unknown as CodeProject,
        backend: fake.backend,
        switches: codeWorkspaceSwitches('web'),
        keys: workspaceKeys('p1', 'server'),
        agent,
        editor: { entries: [] },
        refresh: vi.fn(),
        openFile: () => undefined,
      }) as unknown as WorkspaceValue,
  );
  return (
    <WorkspaceContext value={workspace}>
      <AgentPanel />
    </WorkspaceContext>
  );
}

/**
 * The transcript's reply as the person reads it, top to bottom: each reasoning block, tool card, row of folded calls
 * and stretch of words.
 */
function readOrder(): string[] {
  const transcript = screen.getByRole('region', { name: String(t('code.agent.transcript')) });
  const words = new Set([FIRST_WORDS, LAST_WORDS, `${FIRST_WORDS}\n\n${LAST_WORDS}`]);
  return [
    ...transcript.querySelectorAll('[data-ui="thinking-block"], [data-ui="tool-call-card"], [data-ui="disclosure"], p'),
  ].flatMap((element): string[] => {
    const ui = element.getAttribute('data-ui');
    if (ui === 'thinking-block') return ['thinking'];
    if (ui === 'tool-call-card') return ['tool'];
    if (ui === 'disclosure')
      return element.closest('[data-ui="thinking-block"], [data-ui="tool-call-card"]') === null ? ['calls'] : [];
    const text = element.textContent.trim();
    return element.tagName === 'P' && words.has(text) ? [`words:${text}`] : [];
  });
}

describe('a running reply in the Code tab', () => {
  it('draws its reasoning, calls and words in the order they came, and keeps that order when it ends', async () => {
    const fake = engine();
    const docs = new Map<string, string>();
    const agent = createAgentController({
      api: fake.api,
      backend: fake.backend,
      markdown: { openStream: vi.fn(), closeStream: vi.fn(), renderMessages: vi.fn(() => Promise.resolve()) },
      switches: codeWorkspaceSwitches('web'),
      permissionMode: 'ask',
    });
    const handle = createInProcessApiClient({
      scenario: { global: 'populated', endpoints: {} },
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    handles.push(handle);
    const services = createTestServices({ api: handle.client, apiHandle: handle, markdown: markdownOf(() => docs) });
    render(
      <VirtuosoMockContext.Provider value={{ viewportHeight: 4_000, itemHeight: 400 }}>
        <TestProviders services={services} layout={createFakeLayoutController('expanded')}>
          <MemoryRouter>
            <Panel agent={agent} fake={fake} />
          </MemoryRouter>
        </TestProviders>
      </VirtuosoMockContext.Provider>,
    );
    await waitFor(() => {
      expect(agent.state().status).toBe('ready');
    });
    await act(async () => {
      void agent.send('Is the server up?');
      await Promise.resolve();
    });
    // What the pipeline has of the reply's words: each stretch's own document, and (all of them) the reply's.
    const key = fake.key();
    docs.set(`${key}#text4`, FIRST_WORDS);
    docs.set(`${key}#text7`, LAST_WORDS);
    docs.set(key, `${FIRST_WORDS}\n\n${LAST_WORDS}`);
    await act(async () => {
      fake.stream();
      await new Promise((resolve) => setTimeout(resolve, 200));
    });

    await waitFor(() => {
      expect(readOrder()).toEqual([
        'thinking',
        'tool',
        'thinking',
        `words:${FIRST_WORDS}`,
        'tool',
        `words:${LAST_WORDS}`,
      ]);
    });

    // Over: the same order, its two calls (and the reasoning between them) folded into one row where the first was.
    await act(async () => {
      fake.complete();
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    await waitFor(() => {
      expect(readOrder()).toEqual(['thinking', 'calls', `words:${FIRST_WORDS}`, `words:${LAST_WORDS}`]);
    });
    agent.dispose();
  });
});
