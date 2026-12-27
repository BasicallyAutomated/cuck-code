/**
 * A running reply whose stream is lost (2026-11-30, the owner on an iPhone in AutoHUB). The run goes on on the server; only the page's stream to it was lost (the relay's, the
 * gateway's or the hub's `engine-unavailable`, the network, a stream closing with no end). The reply says
 * "Reconnecting…", the page asks the engine (honouring its Retry-After) until it answers, then follows the same reply
 * again as it stands (`snapshot`), and the reply goes on. Only the server's own end shows the turn error.
 * Negative control: on the controller before this (main f1c78fa6e) the first case ends in the turn error, not running.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ApiErrorBody,
  CodeSession,
  CursorPage,
  Message,
  StreamLifecycleEvent,
  StreamOutcome,
} from '../../../../src/api/contract/index.ts';
import { ApiRequestError } from '../../../../src/api/client.ts';
import { createAgentController } from '../../../../src/features/code/state/agent.ts';
import { turnStatusOf } from '../../../../src/features/code/state/turn-status.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';

const SESSION: CodeSession = {
  id: 's1',
  projectId: 'p1',
  title: 'Fix the build',
  permissionMode: 'ask',
  toolHost: 'server',
  toolsets: ['files', 'commands', 'git', 'tests'],
  status: 'idle',
  rules: { edits: false, commands: [], tools: [] },
  messageCount: 0,
  createdAt: '2026-11-30T08:00:00.000Z',
  updatedAt: '2026-11-30T08:00:00.000Z',
};

const failure = (code: ApiErrorBody['code'], retryAfterMs?: number): ApiErrorBody => ({
  code,
  message: code,
  retryable: true,
  requestId: 'req',
  ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
});

const reply = (id: string, content: string, status: Message['status'] = 'streaming'): Message => ({
  id,
  conversationId: 's1',
  role: 'assistant',
  content,
  status,
  position: 2,
  createdAt: '2026-11-30T08:00:01.000Z',
  parts: [{ type: 'text', text: content }],
});

interface Opened {
  readonly request: {
    readonly assistantClientMessageId: string;
    readonly content: string;
    readonly snapshot?: boolean;
  };
  readonly emit: (event: StreamLifecycleEvent) => void;
  readonly finish: (outcome: StreamOutcome) => void;
  readonly cancel: ReturnType<typeof vi.fn>;
  readonly detach: ReturnType<typeof vi.fn>;
}

function setup() {
  const opened: Opened[] = [];
  const startTurn = vi.fn(
    (_sessionId: string, request: Opened['request'], onEvent: (event: StreamLifecycleEvent) => void) => {
      let finish: (outcome: StreamOutcome) => void = () => undefined;
      const done = new Promise<StreamOutcome>((resolve) => (finish = resolve));
      const cancel = vi.fn();
      const detach = vi.fn(() => {
        finish({ kind: 'error', error: failure('cancelled'), partial: null });
      });
      opened.push({ request, emit: onEvent, finish, cancel, detach });
      return { docId: request.assistantClientMessageId, done, cancel, detach };
    },
  );
  const page = (data: readonly unknown[]): CursorPage<never> =>
    ({ data, prevCursor: null, nextCursor: null }) as unknown as CursorPage<never>;
  const api = {
    listCodeSessions: vi.fn(() => Promise.resolve(page([SESSION]))),
    startCodeSession: vi.fn(),
    getCodeSession: vi.fn<(id: string) => Promise<CodeSession>>(),
    listCodeSessionMessages: vi.fn(() => Promise.resolve(page([]))),
    updateCodeSession: vi.fn(),
    actOnCodePart: vi.fn(),
    rewindCodeSession: vi.fn(),
    forkCodeSession: vi.fn(),
    steerCodeMessage: vi.fn(),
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
  const markdown = { openStream: vi.fn(), closeStream: vi.fn(), renderMessages: vi.fn(() => Promise.resolve()) };
  const agent = createAgentController({
    api,
    backend,
    markdown,
    switches: codeWorkspaceSwitches('web'),
    permissionMode: 'ask',
  });
  /** The reply this page sent (its id is the run key). */
  const replyId = (): string => opened[0]?.request.assistantClientMessageId ?? '';
  const replyOf = (): Message | undefined => agent.state().messages.find((message) => message.role === 'assistant');
  const statusLine = () =>
    turnStatusOf({
      message: replyOf() ?? null,
      activity: agent.state().activity,
      waiting: 0,
      reconnecting: agent.state().reconnecting,
    }).kind;
  return { agent, api, startTurn, opened, replyId, replyOf, statusLine };
}

/** Sends a message and lets its reply begin: its head and its first words. */
async function sendAndStream(harness: ReturnType<typeof setup>): Promise<void> {
  await harness.agent.start();
  void harness.agent.send('fix the build');
  await vi.advanceTimersByTimeAsync(0);
  const id = harness.replyId();
  harness.opened[0]?.emit({ type: 'message.created', message: reply(id, '') });
  harness.opened[0]?.emit({ type: 'message.part', messageId: id, index: 0, part: { type: 'text', text: 'Reading' } });
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('a running reply whose stream is lost', () => {
  it('says Reconnecting, waits for the engine (its Retry-After too), then goes on as it stands: no error card', async () => {
    const harness = setup();
    const { agent, api, opened, replyId, replyOf, statusLine } = harness;
    await sendAndStream(harness);
    // The hub's tunnel to the app dropped: the stream fails with the engine not answering.
    opened[0]?.finish({ kind: 'error', error: failure('engine_unreachable'), partial: replyOf() ?? null });
    await vi.advanceTimersByTimeAsync(0);
    expect(agent.state().turnError).toBeNull();
    expect(agent.state().running).toBe(true);
    expect(agent.state().reconnecting).toBe(true);
    expect(statusLine()).toBe('reconnecting');
    // The words so far stay; the reply is still running (never marked failed).
    expect(replyOf()).toMatchObject({ status: 'streaming', content: '' });
    expect(api.getCodeSession).not.toHaveBeenCalled();

    // The engine still does not answer, and says when to ask again.
    api.getCodeSession.mockRejectedValueOnce(new ApiRequestError(failure('engine_unreachable', 5000)));
    await vi.advanceTimersByTimeAsync(1000);
    expect(api.getCodeSession).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4000);
    expect(api.getCodeSession).toHaveBeenCalledTimes(1);
    expect(agent.state().turnError).toBeNull();

    // It answers: the reply still runs there, and is followed again by its id, as it stands.
    api.getCodeSession.mockResolvedValueOnce({ ...SESSION, status: 'running', answeringReplyId: replyId() });
    await vi.advanceTimersByTimeAsync(1000);
    expect(api.getCodeSession).toHaveBeenCalledTimes(2);
    expect(opened).toHaveLength(2);
    expect(opened[1]?.request).toMatchObject({ assistantClientMessageId: replyId(), snapshot: true });
    expect(agent.state().reconnecting).toBe(true);
    opened[1]?.emit({ type: 'message.created', message: reply(replyId(), 'Reading the notes') });
    expect(agent.state().reconnecting).toBe(false);
    expect(replyOf()?.parts).toEqual([{ type: 'text', text: 'Reading the notes' }]);

    // And ends as the server ends it.
    opened[1]?.finish({ kind: 'completed', message: reply(replyId(), 'Reading the notes. Fixed.', 'complete') });
    await vi.advanceTimersByTimeAsync(0);
    expect(agent.state()).toMatchObject({ running: false, reconnecting: false, turnError: null });
    expect(replyOf()).toMatchObject({ status: 'complete', content: 'Reading the notes. Fixed.' });
    agent.dispose();
  });

  it('a stream that closes with no end, then a reply that ended meanwhile: its real end, no error card', async () => {
    const harness = setup();
    const { agent, api, opened, replyId, replyOf } = harness;
    await sendAndStream(harness);
    opened[0]?.finish({ kind: 'error', error: failure('stream_interrupted'), partial: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(agent.state()).toMatchObject({ running: true, reconnecting: true, turnError: null });
    // It ended while the page could not hear it: re-attaching answers its end (the same reply id, never a new turn).
    api.getCodeSession.mockResolvedValueOnce(SESSION);
    await vi.advanceTimersByTimeAsync(1000);
    expect(opened[1]?.request).toMatchObject({ assistantClientMessageId: replyId(), snapshot: true });
    opened[1]?.emit({ type: 'message.created', message: reply(replyId(), 'Done.') });
    opened[1]?.finish({ kind: 'completed', message: reply(replyId(), 'Done.', 'complete') });
    await vi.advanceTimersByTimeAsync(0);
    expect(agent.state()).toMatchObject({ running: false, reconnecting: false, turnError: null });
    expect(replyOf()).toMatchObject({ status: 'complete', content: 'Done.' });
    agent.dispose();
  });

  it('the server’s own error still shows the error card (it ended the reply)', async () => {
    const harness = setup();
    const { agent, api, opened, replyId } = harness;
    await sendAndStream(harness);
    const error = { ...failure('server'), retryable: false };
    opened[0]?.emit({ type: 'message.error', messageId: replyId(), error });
    opened[0]?.finish({ kind: 'error', error, partial: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(agent.state()).toMatchObject({ running: false, reconnecting: false, turnError: { code: 'server' } });
    // Even a transport-looking code the server sends as the reply's end is its end, not a lost stream.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(api.getCodeSession).not.toHaveBeenCalled();
    expect(opened).toHaveLength(1);
    agent.dispose();
  });

  it('a refusal while reconnecting (the session is gone) ends it with that error', async () => {
    const harness = setup();
    const { agent, api, opened } = harness;
    await sendAndStream(harness);
    opened[0]?.finish({ kind: 'error', error: failure('network'), partial: null });
    await vi.advanceTimersByTimeAsync(0);
    api.getCodeSession.mockRejectedValueOnce(new ApiRequestError({ ...failure('not_found'), retryable: false }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(agent.state()).toMatchObject({ running: false, reconnecting: false, turnError: { code: 'not_found' } });
    agent.dispose();
  });

  it('Stop pressed while it reconnects is sent once the reply is followed again', async () => {
    const harness = setup();
    const { agent, api, opened, replyId } = harness;
    await sendAndStream(harness);
    opened[0]?.finish({ kind: 'error', error: failure('engine_unreachable'), partial: null });
    await vi.advanceTimersByTimeAsync(0);
    agent.stop();
    api.getCodeSession.mockResolvedValueOnce({ ...SESSION, status: 'running', answeringReplyId: replyId() });
    await vi.advanceTimersByTimeAsync(1000);
    expect(opened[1]?.cancel).not.toHaveBeenCalled();
    opened[1]?.emit({ type: 'message.created', message: reply(replyId(), 'Reading') });
    expect(opened[1]?.cancel).toHaveBeenCalledTimes(1);
    agent.dispose();
  });

  it('a page shown again after a while (iOS dropped it in the background) follows the reply again as it stands', async () => {
    const harness = setup();
    const { agent, api, opened, replyId } = harness;
    await sendAndStream(harness);
    let visibility: DocumentVisibilityState = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    try {
      visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(60_000);
      visibility = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);
      // The old stream may be dead and silent: it is let go (never stopped), and the reply is followed again.
      expect(opened[0]?.detach).toHaveBeenCalledTimes(1);
      expect(opened[0]?.cancel).not.toHaveBeenCalled();
      expect(opened).toHaveLength(2);
      expect(opened[1]?.request).toMatchObject({ assistantClientMessageId: replyId(), snapshot: true });
      expect(agent.state()).toMatchObject({ running: true, turnError: null });
      expect(api.getCodeSession).not.toHaveBeenCalled();
      // A glance away (under a few seconds) changes nothing.
      visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(1000);
      visibility = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      expect(opened).toHaveLength(2);
    } finally {
      Reflect.deleteProperty(document, 'visibilityState');
      agent.dispose();
    }
  });

  it('a reply re-attached on open whose request the engine does not answer reconnects too', async () => {
    const harness = setup();
    const { agent, api, opened } = harness;
    api.listCodeSessions.mockResolvedValueOnce({
      data: [{ ...SESSION, status: 'running', answeringReplyId: 'r1' }],
      prevCursor: null,
      nextCursor: null,
    } as unknown as CursorPage<never>);
    await agent.start();
    expect(opened[0]?.request).toMatchObject({ assistantClientMessageId: 'r1', snapshot: true });
    opened[0]?.finish({ kind: 'error', error: failure('engine_unreachable'), partial: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(agent.state()).toMatchObject({ running: true, reconnecting: true, turnError: null });
    api.getCodeSession.mockResolvedValueOnce({ ...SESSION, status: 'running', answeringReplyId: 'r1' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(opened[1]?.request).toMatchObject({ assistantClientMessageId: 'r1', snapshot: true });
    agent.dispose();
  });
});
