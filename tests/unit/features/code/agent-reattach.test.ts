/**
 * A page opened while the session is still answering (overnight 2026-11-19, the app hunt's finding 1): the reply in
 * flight shows as running, is followed again by its id (so its waiting card comes back and Stop works), and a send
 * steers it (it lands between its steps). Before, `load()` ignored `answeringReplyId`: the transcript came back empty, every message
 * failed with "already answering", and there was no Stop.
 */
import { describe, expect, it, vi } from 'vitest';
import type {
  CodeSession,
  CursorPage,
  Message,
  MessagePart,
  StreamLifecycleEvent,
  StreamOutcome,
} from '../../../../src/api/contract/index.ts';
import { createAgentController, PREPARE_MS, textStretches } from '../../../../src/features/code/state/agent.ts';
import { textDocKey } from '../../../../src/app/markdown/index.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';

const SESSION: CodeSession = {
  id: 's1',
  projectId: 'p1',
  title: 'New session',
  permissionMode: 'ask',
  toolHost: 'server',
  toolsets: ['files', 'commands', 'git', 'tests'],
  status: 'running',
  rules: { edits: false, commands: [], tools: [] },
  messageCount: 0,
  createdAt: '2026-11-19T08:00:00.000Z',
  updatedAt: '2026-11-19T08:00:00.000Z',
  answeringReplyId: 'r1',
};

const HISTORY: Message[] = [
  {
    id: 't1:in',
    conversationId: 's1',
    role: 'user',
    content: 'fix it',
    status: 'complete',
    position: 1,
    createdAt: '2026-11-19T08:00:00.000Z',
  },
  {
    id: 'r1',
    clientMessageId: 'r1',
    replyId: 'r1',
    conversationId: 's1',
    role: 'assistant',
    content: '',
    status: 'streaming',
    position: 2,
    createdAt: '2026-11-19T08:00:00.000Z',
    parts: [],
  },
];

const page = (data: readonly unknown[]): CursorPage<never> =>
  ({ data, prevCursor: null, nextCursor: null }) as unknown as CursorPage<never>;

function setup(
  kind: 'server' | 'local',
  session: CodeSession = SESSION,
  history: readonly Message[] = HISTORY,
  prepare?: (messages: readonly Message[], sessionId: string) => Promise<void>,
) {
  let finish: (outcome: StreamOutcome) => void = () => undefined;
  const events: ((event: StreamLifecycleEvent) => void)[] = [];
  const cancel = vi.fn();
  const startTurn = vi.fn((_sessionId: string, _request: unknown, onEvent: (event: StreamLifecycleEvent) => void) => {
    events.push(onEvent);
    return {
      docId: 'r1',
      done: new Promise<StreamOutcome>((resolve) => (finish = resolve)),
      cancel,
      detach: () => undefined,
    };
  });
  const api = {
    listCodeSessions: vi.fn(() => Promise.resolve(page([session]))),
    startCodeSession: vi.fn(),
    getCodeSession: vi.fn(),
    listCodeSessionMessages: vi.fn(() => Promise.resolve(page(history))),
    updateCodeSession: vi.fn(),
    actOnCodePart: vi.fn(),
    rewindCodeSession: vi.fn(),
    forkCodeSession: vi.fn(),
    // A message sent while it runs is a steer of the running reply (2026-11-29).
    steerCodeMessage: vi.fn(() => Promise.resolve({ status: 'queued' as const, replyId: 'r1' })),
    // A client-hosted reply is followed on the server's stream, without the local host.
    sendCodeMessage: vi.fn(
      (_sessionId: string, _request: unknown, options: { onEvent: (e: StreamLifecycleEvent) => void }) =>
        startTurn(_sessionId, _request, options.onEvent),
    ),
  };
  const hostTurn = vi.fn();
  const backend = {
    kind,
    projectId: 'p1',
    toolHost: kind === 'local' ? 'client' : 'server',
    startTurn: kind === 'local' ? hostTurn : startTurn,
    commandOutput: () => null,
    hostPermissions: null,
    restoreCheckpoint: null,
  } as unknown as CodeWorkspaceBackend;
  const markdown = { openStream: vi.fn(), closeStream: vi.fn(), renderMessages: vi.fn(() => Promise.resolve()) };
  const agent = createAgentController({
    api,
    backend,
    markdown,
    switches: codeWorkspaceSwitches('web'),
    permissionMode: 'ask',
    ...(prepare === undefined ? {} : { prepare }),
  });
  return {
    agent,
    api,
    markdown,
    startTurn,
    hostTurn,
    cancel,
    events,
    finish: (outcome: StreamOutcome) => {
      finish(outcome);
    },
  };
}

describe('opening a session that is still answering', () => {
  it('shows it running and follows the reply again by its id', async () => {
    const { agent, api, startTurn, events } = setup('server');
    await agent.start();
    expect(agent.state().running).toBe(true);
    expect(startTurn).toHaveBeenCalledTimes(1);
    expect(startTurn.mock.calls[0]?.[1]).toMatchObject({ assistantClientMessageId: 'r1', content: '' });
    // The replayed card lands on the reply the history already drew (no second reply row).
    events[0]?.({
      type: 'message.part',
      messageId: 'r1',
      index: 0,
      part: {
        type: 'permission_request',
        id: 'q1',
        action: 'edit',
        tool: 'write_file',
        target: 'a.md',
        cwd: null,
        sessionRule: '',
        options: ['allow_once', 'allow_session', 'deny'],
        status: 'pending',
        decision: null,
      },
    });
    const replies = agent.state().messages.filter((message) => message.role === 'assistant');
    expect(replies).toHaveLength(1);
    expect(replies[0]?.parts?.[0]).toMatchObject({ id: 'q1', status: 'pending' });
    // A message sent while it runs steers the reply (it lands between its steps), never "already answering".
    await agent.send('another');
    expect(startTurn).toHaveBeenCalledTimes(1);
    expect(api.steerCodeMessage).toHaveBeenCalledWith('s1', expect.objectContaining({ content: 'another' }));
    expect(agent.state().steers).toMatchObject([{ text: 'another', status: 'queued' }]);
    agent.dispose();
  });

  it('a client-hosted reply is followed without the local host (nothing runs twice), and Stop cancels it', async () => {
    const { agent, api, hostTurn, cancel } = setup('local', { ...SESSION, toolHost: 'client' });
    await agent.start();
    expect(hostTurn).not.toHaveBeenCalled();
    expect(api.sendCodeMessage).toHaveBeenCalledTimes(1);
    expect(agent.state().running).toBe(true);
    await agent.act({ kind: 'stop' });
    expect(cancel).toHaveBeenCalledTimes(1);
    // Leaving the page does not stop a reply it only re-attached to.
    agent.dispose();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('a session that is not answering opens idle', async () => {
    const { answeringReplyId: _gone, ...idle } = SESSION;
    const { agent, startTurn } = setup('server', { ...idle, status: 'idle' });
    await agent.start();
    expect(agent.state().running).toBe(false);
    expect(startTurn).not.toHaveBeenCalled();
    agent.dispose();
  });

  // 2026-11-29, the owner. The page followed a running reply from its first event: the reply it had drawn emptied and grew back.
  describe('as it stands (`snapshot`)', () => {
    /** The running reply as the page lists it: reasoning, words, a call and its result, and words still being said. */
    const PARTS = [
      { type: 'thinking', text: 'Read the notes first.' },
      { type: 'text', text: 'Reading the notes.' },
      { type: 'tool_call', id: 'c1', name: 'read_file', input: '{"path":"notes.md"}' },
      { type: 'tool_result', toolCallId: 'c1', output: 'green', isError: false },
      { type: 'text', text: '\n\nThe build ' },
    ] as const satisfies readonly MessagePart[];
    const RUNNING: Message[] = [
      HISTORY[0] as Message,
      { ...(HISTORY[1] as Message), content: 'Reading the notes.\n\nThe build ', parts: PARTS },
    ];

    it('asks for the reply as it stands, keeps it drawn, and streams its open words on in their document', async () => {
      const { agent, startTurn, events, markdown } = setup('server', SESSION, RUNNING);
      await agent.start();
      // Negative control (the old request): without `snapshot` the server replays every event since the reply began.
      expect(startTurn.mock.calls[0]?.[1]).toMatchObject({ assistantClientMessageId: 'r1', snapshot: true });
      // The head: the reply as it stands now (one more word than the page had).
      const head: Message = {
        ...(RUNNING[1] as Message),
        id: 'r1',
        content: 'Reading the notes.\n\nThe build is',
        parts: [...PARTS.slice(0, 4), { type: 'text', text: '\n\nThe build is' }],
      };
      markdown.renderMessages.mockClear();
      events[0]?.({ type: 'message.created', message: head });
      const reply = (): Message | undefined => agent.state().messages.find((message) => message.role === 'assistant');
      // Never emptied: every part is still there.
      expect(reply()?.parts).toHaveLength(5);
      // Its words are rendered at once (cache hits for what the page drew), each stretch its own document.
      expect(markdown.renderMessages).toHaveBeenCalledWith([
        expect.objectContaining({ key: textDocKey('r1', 1), content: 'Reading the notes.' }),
        expect.objectContaining({ key: textDocKey('r1', 4), content: '\n\nThe build is' }),
      ]);
      // The open stretch is sent again whole: its document opens, so its words stream on (the old page saw a text
      // part where one already was and opened nothing, so the words froze until the stretch ended).
      events[0]?.({
        type: 'message.part',
        messageId: 'r1',
        index: 4,
        part: { type: 'text', text: '\n\nThe build is' },
      });
      expect(markdown.openStream).toHaveBeenCalledWith(textDocKey('r1', 4), 's1');
      expect(reply()?.parts).toHaveLength(5);
      agent.dispose();
    });

    it('a stretch begins at a new index, ends when its part is sent again, and an ended one never reopens', () => {
      const stretches = textStretches();
      expect(stretches.part(1)).toBe(true);
      expect(stretches.part(1)).toBe(false);
      expect(stretches.part(1)).toBe(false);
      expect(stretches.part(4)).toBe(true);
      // A new stretch ends the open one (as the api worker's documents do).
      expect(stretches.part(6)).toBe(true);
      expect(stretches.part(4)).toBe(false);
    });
  });

  // The words show the moment they are here (2026-12-25); an earlier page, above the reader, still waits for its info lines, at most PREPARE_MS.
  it('shows the newest words without waiting for what the page prepares; an earlier page waits at most PREPARE_MS', async () => {
    vi.useFakeTimers();
    try {
      const { answeringReplyId: _gone, ...idle } = SESSION;
      const prepare = vi.fn(() => new Promise<void>(() => undefined));
      const { agent, api } = setup('server', { ...idle, status: 'idle' }, HISTORY, prepare);
      const earlier = HISTORY.map((message) => ({
        ...message,
        id: `old-${message.id}`,
        clientMessageId: `old-${message.id}`,
        replyId: `old-${message.id}`,
        status: 'complete' as const,
      }));
      api.listCodeSessionMessages.mockResolvedValueOnce({ ...page(HISTORY), prevCursor: 'c1' });
      api.listCodeSessionMessages.mockResolvedValueOnce(page(earlier));
      const started = agent.start();
      await vi.advanceTimersByTimeAsync(0);
      await started;
      expect(prepare).toHaveBeenCalledWith(HISTORY, 's1');
      expect(agent.state().status).toBe('ready');
      expect(agent.state().messages.map((message) => message.id)).toEqual(HISTORY.map((message) => message.id));
      await vi.advanceTimersByTimeAsync(PREPARE_MS - 1);
      expect(prepare).toHaveBeenLastCalledWith(earlier, 's1');
      expect(agent.state().messages).toHaveLength(HISTORY.length);
      await vi.advanceTimersByTimeAsync(1);
      expect(agent.state().messages).toHaveLength(HISTORY.length * 2);
      agent.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
