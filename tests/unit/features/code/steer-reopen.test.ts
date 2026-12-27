/**
 * Repro (backlog mid-reply-messages-vanish-on-leave): messages sent while a reply runs and not yet landed stay queued
 * when the person leaves the chat and comes back: the session's read lists them (`pendingSteers`) and the page rebuilds
 * its queued list from them; the reply's `steer` part still settles each, and none is listed twice.
 */
import { describe, expect, it, vi } from 'vitest';
import type { CodeSession, CursorPage, Message, StreamLifecycleEvent } from '../../../../src/api/contract/index.ts';
import { createAgentController } from '../../../../src/features/code/state/agent.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';

const SESSION: CodeSession = {
  id: 's1',
  projectId: 'p1',
  title: 't',
  permissionMode: 'ask',
  toolHost: 'server',
  toolsets: ['files', 'commands', 'git', 'tests'],
  status: 'running',
  rules: { edits: false, commands: [], tools: [] },
  messageCount: 0,
  createdAt: '2026-12-07T08:00:00.000Z',
  updatedAt: '2026-12-07T08:00:00.000Z',
  answeringReplyId: 'r1',
  pendingSteers: [
    { id: 'st1', text: 'also BANANA', replyId: 'n1', sentAt: '2026-12-07T08:01:00.000Z' },
    { id: 'st2', text: 'and APPLE', replyId: 'n2', sentAt: '2026-12-07T08:02:00.000Z' },
  ],
};

const REPLY: Message = {
  id: 'r1',
  clientMessageId: 'r1',
  replyId: 'r1',
  conversationId: 's1',
  role: 'assistant',
  content: '',
  status: 'streaming',
  position: 2,
  createdAt: '2026-12-07T08:00:00.000Z',
  parts: [],
};

function setup(session: CodeSession) {
  const events: ((event: StreamLifecycleEvent) => void)[] = [];
  const page = (data: readonly unknown[]): CursorPage<never> =>
    ({ data, prevCursor: null, nextCursor: null }) as unknown as CursorPage<never>;
  const api = {
    forkCodeSession: vi.fn(),
    startCodeSession: vi.fn(),
    updateCodeSession: vi.fn(),
    rewindCodeSession: vi.fn(),
    actOnCodePart: vi.fn(),
    listCodeSessions: vi.fn(() => Promise.resolve(page([session]))),
    getCodeSession: vi.fn(() => Promise.resolve(session)),
    listCodeSessionMessages: vi.fn(() => Promise.resolve(page([REPLY]))),
    steerCodeMessage: vi.fn(() => Promise.resolve({ status: 'queued' as const, replyId: 'r1' })),
    sendCodeMessage: vi.fn(
      (_sessionId: string, _request: unknown, options: { onEvent: (e: StreamLifecycleEvent) => void }) => {
        events.push(options.onEvent);
        return { docId: 'r1', done: new Promise<never>(() => undefined), cancel: vi.fn(), detach: () => undefined };
      },
    ),
  };
  const backend = {
    kind: 'server',
    projectId: 'p1',
    toolHost: 'server',
    startTurn: (_sessionId: string, _request: unknown, onEvent: (event: StreamLifecycleEvent) => void) => {
      events.push(onEvent);
      return { docId: 'r1', done: new Promise<never>(() => undefined), cancel: vi.fn(), detach: () => undefined };
    },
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
  return { agent, events };
}

describe('reopening a chat whose reply still runs', () => {
  it('shows the messages the server still holds as queued, and a landed one leaves the list', async () => {
    const { agent, events } = setup(SESSION);
    await agent.start();
    expect(agent.state().steers).toMatchObject([
      { id: 'st1', text: 'also BANANA', status: 'queued', replyId: 'n1' },
      { id: 'st2', text: 'and APPLE', status: 'queued', replyId: 'n2' },
    ]);
    events[0]?.({
      type: 'message.part',
      messageId: 'r1',
      index: 0,
      part: {
        type: 'steer',
        id: 'st1',
        text: 'also BANANA',
        status: 'delivered',
        sentAt: '2026-12-07T08:01:00.000Z',
        afterStep: 1,
        nextReplyId: null,
      },
    });
    expect(agent.state().steers.map((steer) => steer.id)).toEqual(['st2']);
    agent.dispose();
  });

  it('lists nothing when the reply is no longer running', async () => {
    const { answeringReplyId: _gone, ...idle } = SESSION;
    const { agent } = setup({ ...idle, status: 'idle' });
    await agent.start();
    expect(agent.state().steers).toEqual([]);
    agent.dispose();
  });
});
