/**
 * Edit and Resend of the person's words take the conversation back (2026-12-09): the turn of
 * that message and every later one are rewound, then the words (as they were, or edited) are sent. A refused rewind
 * sends nothing. Against fakes of the sessions api, so each step is seen as the call it makes.
 */
import { describe, expect, it, vi } from 'vitest';
import type {
  CodeSession,
  CursorPage,
  Message,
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

function setup(rewind?: () => Promise<unknown>) {
  const turns: { content: string; replyKey: string | undefined; cancel: ReturnType<typeof vi.fn> }[] = [];
  const startTurn = vi.fn(
    (
      _id: string,
      request: { content: string; assistantClientMessageId?: string },
      _onEvent: (event: StreamLifecycleEvent) => void,
    ) => {
      let finish: (o: StreamOutcome) => void = () => undefined;
      const done = new Promise<StreamOutcome>((resolve) => (finish = resolve));
      const cancel = vi.fn(() => {
        finish({
          kind: 'error',
          error: { code: 'cancelled', message: 'x', requestId: 'r', retryable: false },
        } as never);
      });
      turns.push({ content: request.content, replyKey: request.assistantClientMessageId, cancel });
      return { docId: 'd', done, cancel };
    },
  );
  const page = (data: readonly unknown[]) =>
    ({ data, prevCursor: null, nextCursor: null }) as unknown as CursorPage<never>;
  const api = {
    listCodeSessions: vi.fn(() => Promise.resolve(page([SESSION]))),
    startCodeSession: vi.fn(),
    getCodeSession: vi.fn(() => Promise.resolve(SESSION)),
    listCodeSessionMessages: vi.fn(() => Promise.resolve(page(HISTORY))),
    updateCodeSession: vi.fn(),
    actOnCodePart: vi.fn(),
    rewindCodeSession: vi.fn(
      rewind ??
        (() =>
          Promise.resolve({
            restored: [],
            deleted: [],
            droppedMessageIds: [],
            restore: 'conversation',
            continues: null,
          })),
    ),
    forkCodeSession: vi.fn(),
    sendCodeMessage: vi.fn(),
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

describe('resend and edit of the person’s words', () => {
  it('resends an earlier message from where it was: its turn and every later one leave, then the words go', async () => {
    const { agent, api, turns } = setup();
    await agent.start();
    expect(await agent.resendFrom('t1:in', 'fix it')).toBe(true);
    // The turn is named by its reply (the id the server knows for words sent in this page too); the files stay.
    expect(api.rewindCodeSession).toHaveBeenCalledWith('s1', 't1', { restore: 'conversation' });
    expect(turns.map((turn) => turn.content)).toEqual(['fix it']);
    const ids = agent.state().messages.map((m) => m.id);
    for (const gone of ['t1:in', 't1', 't2:in', 't2']) expect(ids).not.toContain(gone);
    expect(
      agent
        .state()
        .messages.filter((m) => m.role === 'user')
        .map((m) => m.content),
    ).toEqual(['fix it']);
  });

  it('sends the edited words in place of the message, keeping the turns before it', async () => {
    const { agent, api, turns } = setup();
    await agent.start();
    expect(await agent.resendFrom('t2:in', 'now the unit tests only')).toBe(true);
    expect(api.rewindCodeSession).toHaveBeenCalledWith('s1', 't2', { restore: 'conversation' });
    expect(turns.map((turn) => turn.content)).toEqual(['now the unit tests only']);
    expect(
      agent
        .state()
        .messages.map((m) => m.content)
        .slice(0, 3),
    ).toEqual(['fix it', 'done', 'now the unit tests only']);
  });

  it('puts the files back too when asked', async () => {
    const { agent, api } = setup();
    await agent.start();
    await agent.resendFrom('t2:in', 'again', 'conversation_and_files');
    expect(api.rewindCodeSession).toHaveBeenCalledWith('s1', 't2', { restore: 'conversation_and_files' });
  });

  it('sends nothing when the rewind is refused, and says why', async () => {
    const refusal = Object.assign(new Error('open in its terminal'), {
      body: { code: 'conflict', message: 'open in its terminal', requestId: 'r', retryable: false },
    });
    const { agent, turns } = setup(() => Promise.reject(refusal));
    await agent.start();
    expect(await agent.resendFrom('t1:in', 'fix it')).toBe(false);
    expect(turns).toHaveLength(0);
    expect(agent.state().turnError).not.toBeNull();
    expect(agent.state().messages.map((m) => m.id)).toEqual(['t1:in', 't1', 't2:in', 't2']);
  });

  it('stops a running reply first, then rewinds its turn and sends again', async () => {
    const { agent, api, turns } = setup();
    await agent.start();
    void agent.send('third');
    expect(agent.state().running).toBe(true);
    // Before its reply says anything the words have no reply row: the turn is named by the reply's key it was sent with.
    const mine = agent.state().messages.at(-1);
    expect(mine?.role).toBe('user');
    expect(await agent.resendFrom(mine?.clientMessageId ?? '', 'third, better')).toBe(true);
    expect(turns[0]?.cancel).toHaveBeenCalledTimes(1);
    expect(api.rewindCodeSession).toHaveBeenCalledWith('s1', turns[0]?.replyKey, { restore: 'conversation' });
    expect(turns.map((turn) => turn.content)).toEqual(['third', 'third, better']);
    expect(
      agent
        .state()
        .messages.filter((m) => m.role === 'user')
        .map((m) => m.content),
    ).toEqual(['fix it', 'now the tests', 'third, better']);
  });

  it('does nothing for a message that is not the person’s words', async () => {
    const { agent, api, turns } = setup();
    await agent.start();
    expect(await agent.resendFrom('t1', 'done')).toBe(false);
    expect(api.rewindCodeSession).not.toHaveBeenCalled();
    expect(turns).toHaveLength(0);
  });
});
