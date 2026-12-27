/**
 * A running reply on the phone reads in the order it happened (2026-11-30, the owner on a portrait phone, a Claude Code
 * chat). The phone's timeline drew every step first, then all the reply's words in one place, and
 * none of its reasoning or its tool calls; it now draws the rows of the desk's one model of a reply (`replyFlow`).
 *
 * Over a real controller and the real PhoneChat: a turn's events arrive as the server sends them
 * (src/api/contract/stream.ts: reasoning, a stretch of words, a command, more reasoning, more words, a tool call, a
 * permission card, the last words still being written), and the timeline draws them in that order; once the reply
 * ends, the same order.
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
import { PhoneChat } from '../../../../src/features/code/views/phone/PhoneChat.tsx';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';
import { createFakeLayoutController, createTestServices, TestProviders } from '../../shell/harness.tsx';

const iso = '2026-11-30T05:30:00.000Z';
const FIRST_WORDS = 'Running the tests.';
const MIDDLE_WORDS = 'They pass.';
const LAST_WORDS = 'Deploying once you allow it.';

/** The reply's parts in the order the server sends them (index = place in the reply). */
const PARTS: readonly MessagePart[] = [
  { type: 'thinking', text: 'Look at the tests first.', durationMs: 900 },
  { type: 'text', text: FIRST_WORDS },
  {
    type: 'command',
    id: 'cmd-1',
    command: 'pnpm test',
    cwd: '.',
    streamId: 'stream-1',
    status: 'succeeded',
    exitCode: 0,
    output: 'ok',
    durationMs: 12,
  },
  { type: 'thinking', text: 'They pass; deploy next.', durationMs: 400 },
  { type: 'text', text: `\n\n${MIDDLE_WORDS}` },
  { type: 'tool_call', id: 'tu-1', name: 'Read', input: '{"target":"deploy.json"}' },
  { type: 'tool_result', toolCallId: 'tu-1', output: '{}', isError: false },
  {
    type: 'permission_request',
    id: 'perm-1',
    action: 'execute',
    tool: 'cmd.run',
    target: 'pnpm deploy',
    cwd: null,
    sessionRule: 'pnpm deploy',
    options: ['allow_once', 'deny'],
    status: 'pending',
    decision: null,
  },
  { type: 'text', text: `\n\n${LAST_WORDS}` },
];

const session: CodeSession = {
  id: 's1',
  projectId: 'p1',
  title: 'Ship it',
  permissionMode: 'ask',
  toolHost: 'server',
  toolsets: ['files', 'commands', 'git', 'tests'],
  status: 'idle',
  rules: { edits: false, commands: [], tools: [] },
  messageCount: 0,
  createdAt: iso,
  updatedAt: iso,
};

/** What the markdown pipeline has rendered of each document (a stretch's words). */
function markdownOf(docs: () => ReadonlyMap<string, string>): MarkdownClient {
  const made = new Map<string, RenderedMessage>();
  return {
    store: {
      get: (key: string) => {
        const text = docs().get(key);
        if (text === undefined) return undefined;
        const known = made.get(key);
        if (known?.plainText === text) return known;
        const next: RenderedMessage = { key, status: 'plain', rev: 1, blocks: [], plainText: text, streaming: false };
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
  const send = (event: StreamLifecycleEvent) => {
    emit?.(event);
  };
  return {
    api,
    backend,
    key: () => assistantKey,
    /** The reply's events up to `count` parts; its last stretch of words is still being written (sent empty). */
    stream: (from: number, to: number) => {
      if (from === 0) send({ type: 'message.created', message: head });
      PARTS.slice(from, to).forEach((part, offset) => {
        const index = from + offset;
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
        message: {
          ...head,
          status: 'complete',
          content: `${FIRST_WORDS}\n\n${MIDDLE_WORDS}\n\n${LAST_WORDS}`,
          parts: PARTS,
        },
      });
    },
  };
}

type Engine = ReturnType<typeof engine>;

const handles: ApiClientHandle[] = [];
// No ResizeObserver here: the one chat's transcript then draws its rows whole, in a plain region (jsdom lays out
// nothing for its virtual list), as the desk's tests read it.
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  for (const handle of handles.splice(0)) handle.dispose();
});

function Phone({ agent, fake }: { readonly agent: AgentController; readonly fake: Engine }) {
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
      <PhoneChat onViewDiff={() => undefined} />
    </WorkspaceContext>
  );
}

const WORDS = new Set([FIRST_WORDS, MIDDLE_WORDS, LAST_WORDS]);

/** The one chat's conversation (2026-12-11: one chat; it was the phone timeline's own). */
const transcript = (): HTMLElement => screen.getByRole('region', { name: String(t('code.agent.transcript')) });
const PIECES =
  '[data-ui="thinking-block"], [data-ui="tool-call-card"], [data-ui="approval-card"], [data-ui="phone-approval"], [data-ui="part-card"], p';
const CARDS =
  '[data-ui="thinking-block"], [data-ui="tool-call-card"], [data-ui="approval-card"], [data-ui="phone-approval"], [data-ui="part-card"]';

/** The conversation as the person reads it, top to bottom: one name per piece. */
function readOrder(): string[] {
  return [...transcript().querySelectorAll(PIECES)].flatMap((element): string[] => {
    const ui = element.getAttribute('data-ui');
    if (ui === 'thinking-block') return ['thinking'];
    if (ui === 'tool-call-card') return ['tool'];
    // The permission's card: waiting with its buttons, else a settled step.
    // On a phone, a waiting one is the large card for one thumb (../../../../src/features/code/views/chat/touch-approvals.ts).
    if (ui === 'phone-approval') return ['approval'];
    if (ui === 'approval-card')
      return element.querySelector('button:not([disabled])') === null ? ['step'] : ['approval'];
    if (ui === 'part-card') {
      if (element.parentElement?.closest(CARDS) != null) return [];
      // The command's card is a step; the permission's card waits with its buttons, a settled one is a step.
      if (element.textContent.includes('pnpm test')) return ['step'];
      return element.querySelector('button') === null ? ['step'] : ['approval'];
    }
    if (element.closest(CARDS) !== null) return [];
    const text = element.textContent.trim();
    if (text === 'Ship it') return ['asked'];
    return WORDS.has(text) ? [`words:${text}`] : [];
  });
}

/** Each piece's element, by its place: the same element while the reply grows means nothing remounted. */
const elements = (): Element[] => [...transcript().querySelectorAll(PIECES)];

describe('a running reply on the phone', () => {
  it('draws its reasoning, words, steps, calls and cards in the order they came, and keeps it when it ends', async () => {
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
      <TestProviders services={services} layout={createFakeLayoutController('compact')}>
        <MemoryRouter>
          <Phone agent={agent} fake={fake} />
        </MemoryRouter>
      </TestProviders>,
    );
    await waitFor(() => {
      expect(agent.state().status).toBe('ready');
    });
    await act(async () => {
      void agent.send('Ship it');
      await Promise.resolve();
    });
    // What the pipeline has of the reply's words: each stretch's own document.
    const key = fake.key();
    docs.set(`${key}#text1`, FIRST_WORDS);
    docs.set(`${key}#text4`, MIDDLE_WORDS);
    docs.set(`${key}#text8`, LAST_WORDS);

    // Half of it in: what came so far, in order.
    await act(async () => {
      fake.stream(0, 4);
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    await waitFor(() => {
      expect(readOrder()).toEqual(['asked', 'thinking', `words:${FIRST_WORDS}`, 'step', 'thinking']);
    });
    const early = elements();

    // The rest: each new row after the ones before, which stay the same elements (nothing remounts).
    await act(async () => {
      fake.stream(4, PARTS.length);
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    const live = [
      'asked',
      'thinking',
      `words:${FIRST_WORDS}`,
      'step',
      'thinking',
      `words:${MIDDLE_WORDS}`,
      'tool',
      'approval',
      `words:${LAST_WORDS}`,
    ];
    await waitFor(() => {
      expect(readOrder()).toEqual(live);
    });
    const now = elements();
    expect(early.every((element, index) => now[index] === element)).toBe(true);

    // Over: the same order (one call, so nothing folds); the card the ended turn left open is a settled step, in its
    // place (a turn's open cards expire with it).
    await act(async () => {
      fake.complete();
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    await waitFor(() => {
      expect(agent.state().running).toBe(false);
    });
    expect(readOrder()).toEqual(live.map((entry) => (entry === 'approval' ? 'step' : entry)));
    agent.dispose();
  });
});
