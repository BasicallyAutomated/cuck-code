/**
 * The session controller and a message's versions (one-chat D1): `switchVersion` asks the server to show another
 * version of the person's words (`switchCodeMessageVersion`) and reads the transcript again in place; a refusal is
 * the turn error and the transcript stays. Words sent again by an Edit or a Resend are a new version of the ones they
 * replaced: once their reply ends, the transcript's versions are read again, so the navigator ‹n/m› shows on them
 * without reopening the chat. Against fakes of the sessions api.
 * Negative control: before this, the controller had no `switchVersion` and an Edit's words never showed versions.
 */
import { describe, expect, it, vi } from 'vitest';
import type {
  CodeSession,
  CursorPage,
  Message,
  MessageVersions,
  StreamLifecycleEvent,
  StreamOutcome,
} from '../../../../src/api/contract/index.ts';
import { createAgentController } from '../../../../src/features/code/state/agent.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';

const at = '2026-12-09T08:00:00.000Z';
const SESSION = {
  id: 's1',
  projectId: 'p1',
  title: 'Session',
  permissionMode: 'ask',
  toolHost: 'server',
  toolsets: [],
  status: 'open',
  rules: { edits: false, commands: [], tools: [] },
  messageCount: 4,
  createdAt: at,
  updatedAt: at,
} as unknown as CodeSession;

const message = (id: string, role: 'user' | 'assistant', content: string, position: number): Message => ({
  id,
  clientMessageId: id,
  conversationId: 's1',
  role,
  content,
  status: 'complete',
  position,
  createdAt: at,
});
const HISTORY = [
  message('t1:in', 'user', 'fix it', 1),
  message('t1', 'assistant', 'done', 2),
  message('t2:in', 'user', 'now the tests', 3),
  message('t2', 'assistant', 'tests pass', 4),
];

const VERSIONS: MessageVersions = { ids: ['t2:in', 't3:in'], index: 1 };
/** The page after an Edit of the second words: they are the second version of two. */
const EDITED = [
  ...HISTORY.slice(0, 2),
  { ...message('t3:in', 'user', 'now the unit tests', 3), versions: VERSIONS },
  message('t3', 'assistant', 'unit tests pass', 4),
];
/** The page with the first version on show again. */
const FIRST = [
  ...HISTORY.slice(0, 2),
  { ...HISTORY[2], versions: { ...VERSIONS, index: 0 } } as Message,
  ...HISTORY.slice(3),
];

const refusal = Object.assign(new Error('answering'), {
  body: { code: 'conflict', message: 'answering', requestId: 'r', retryable: false },
});

function setup(
  pages: readonly (readonly Message[])[],
  switched: () => Promise<unknown> = () => Promise.resolve({ continues: null }),
) {
  const turns: { emit: (event: StreamLifecycleEvent) => void; finish: (outcome: StreamOutcome) => void }[] = [];
  const startTurn = vi.fn((_id: string, _request: unknown, onEvent: (event: StreamLifecycleEvent) => void) => {
    let finish: (o: StreamOutcome) => void = () => undefined;
    const done = new Promise<StreamOutcome>((resolve) => (finish = resolve));
    turns.push({ emit: onEvent, finish });
    return { docId: 'd', done, cancel: vi.fn() };
  });
  let read = 0;
  const page = (data: readonly unknown[]) =>
    ({ data, prevCursor: null, nextCursor: null }) as unknown as CursorPage<never>;
  const api = {
    listCodeSessions: vi.fn(() => Promise.resolve(page([SESSION]))),
    startCodeSession: vi.fn(),
    getCodeSession: vi.fn(() => Promise.resolve(SESSION)),
    listCodeSessionMessages: vi.fn(() => Promise.resolve(page(pages[Math.min(read++, pages.length - 1)] ?? []))),
    updateCodeSession: vi.fn(),
    actOnCodePart: vi.fn(),
    rewindCodeSession: vi.fn(() =>
      Promise.resolve({ restored: [], deleted: [], droppedMessageIds: [], restore: 'conversation', continues: null }),
    ),
    forkCodeSession: vi.fn(),
    sendCodeMessage: vi.fn(),
    switchCodeMessageVersion: vi.fn(switched),
  };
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
    api: api as never,
    backend,
    markdown: { openStream: vi.fn(), closeStream: vi.fn(), renderMessages: vi.fn(() => Promise.resolve()) },
    switches: codeWorkspaceSwitches('web'),
    permissionMode: 'ask',
  });
  return { agent, api, turns };
}

const ids = (messages: readonly Message[]): string[] => messages.map((m) => m.id);

describe('a message’s versions in the session controller', () => {
  it('switchVersion asks the server for that version and reads the transcript again in place', async () => {
    const { agent, api } = setup([EDITED, FIRST]);
    await agent.start();
    const seen: string[] = [];
    agent.subscribe(() => {
      seen.push(agent.state().status);
    });
    await agent.switchVersion('t2:in');
    expect(api.switchCodeMessageVersion).toHaveBeenCalledWith('s1', 't2:in');
    expect(ids(agent.state().messages)).toEqual(['t1:in', 't1', 't2:in', 't2']);
    expect(agent.state().messages[2]?.versions).toEqual({ ids: ['t2:in', 't3:in'], index: 0 });
    // In place: the transcript never went to a loading state in between.
    expect(seen).not.toContain('loading');
  });

  it('a refused switch is the turn error, and the transcript stays', async () => {
    const { agent, api } = setup([EDITED, FIRST], () => Promise.reject(refusal));
    await agent.start();
    await agent.switchVersion('t2:in');
    expect(agent.state().turnError).not.toBeNull();
    expect(ids(agent.state().messages)).toEqual(['t1:in', 't1', 't3:in', 't3']);
    expect(api.listCodeSessionMessages).toHaveBeenCalledTimes(1);
  });

  it('an Edit’s words show their versions once the reply ends', async () => {
    const { agent, turns } = setup([HISTORY, EDITED]);
    await agent.start();
    expect(await agent.resendFrom('t2:in', 'now the unit tests')).toBe(true);
    const turn = turns[0];
    if (turn === undefined) throw new Error('no turn');
    turn.emit({ type: 'message.accepted', message: message('t3:in', 'user', 'now the unit tests', 3) });
    expect(agent.state().messages.find((m) => m.id === 't3:in')?.versions).toBeUndefined();
    turn.finish({ kind: 'completed', message: message('t3', 'assistant', 'unit tests pass', 4) });
    await vi.waitFor(() => {
      expect(agent.state().messages.find((m) => m.id === 't3:in')?.versions).toEqual(VERSIONS);
    });
  });
});
