/**
 * Stale permission cards (measured on apphost, one session): a card whose turn was stopped stayed `pending` in
 * the transcript, the waiting bar offered it on top, and answering it was a silent 404. Now a pending card of a turn
 * that is not the running one reads expired (no waiting bar, no count), and a 404 or 409 on answering expires it with
 * a short notice. The running reply's own card is untouched (the negative control).
 */
import { describe, expect, it, vi } from 'vitest';
import type { CodeSession, CursorPage, Message, PermissionRequestPart } from '../../../../src/api/contract/index.ts';
import { ApiRequestError } from '../../../../src/api/client.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import { createAgentController, pendingParts } from '../../../../src/features/code/state/agent.ts';
import { waitingItems } from '../../../../src/features/code/views/waiting/waiting.ts';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';

const card = (id: string): PermissionRequestPart => ({
  type: 'permission_request',
  id,
  action: 'execute',
  tool: 'proc.spawn',
  target: 'sleep 1',
  cwd: null,
  sessionRule: 'sleep:*',
  options: ['allow_once', 'allow_session', 'deny'],
  status: 'pending',
  decision: null,
});

const reply = (id: string, status: Message['status'], parts: Message['parts']): Message => ({
  id,
  clientMessageId: id,
  replyId: id,
  conversationId: 's1',
  role: 'assistant',
  content: '',
  status,
  position: 2,
  createdAt: '2026-11-25T06:00:00.000Z',
  ...(parts === undefined ? {} : { parts }),
});

const session = (answeringReplyId?: string): CodeSession => ({
  id: 's1',
  projectId: 'p1',
  title: 't',
  permissionMode: 'ask',
  toolHost: 'server',
  toolsets: ['files', 'commands', 'git', 'tests'],
  status: answeringReplyId === undefined ? 'idle' : 'running',
  rules: { edits: false, commands: [], tools: [] },
  messageCount: 0,
  createdAt: '2026-11-25T06:00:00.000Z',
  updatedAt: '2026-11-25T06:00:00.000Z',
  ...(answeringReplyId === undefined ? {} : { answeringReplyId }),
});

function setup(current: CodeSession, history: readonly Message[], act = vi.fn()) {
  const page = (data: readonly unknown[]): CursorPage<never> =>
    ({ data, prevCursor: null, nextCursor: null }) as unknown as CursorPage<never>;
  const api = {
    listCodeSessions: vi.fn(() => Promise.resolve(page([current]))),
    startCodeSession: vi.fn(),
    getCodeSession: vi.fn(),
    listCodeSessionMessages: vi.fn(() => Promise.resolve(page(history))),
    updateCodeSession: vi.fn(),
    actOnCodePart: act,
    rewindCodeSession: vi.fn(),
    forkCodeSession: vi.fn(),
    sendCodeMessage: vi.fn(() => ({
      docId: 'r',
      done: new Promise(() => undefined),
      cancel: vi.fn(),
      detach: vi.fn(),
    })),
  };
  const backend = {
    kind: 'server',
    projectId: 'p1',
    toolHost: 'server',
    startTurn: vi.fn(() => ({ docId: 'r', done: new Promise(() => undefined), cancel: vi.fn(), detach: vi.fn() })),
    commandOutput: () => null,
    hostPermissions: null,
    restoreCheckpoint: null,
  } as unknown as CodeWorkspaceBackend;
  return createAgentController({
    api: api as unknown as Parameters<typeof createAgentController>[0]['api'],
    backend,
    markdown: { openStream: vi.fn(), closeStream: vi.fn(), renderMessages: vi.fn(() => Promise.resolve()) },
    switches: codeWorkspaceSwitches('web'),
    permissionMode: 'ask',
  });
}

const partsOf = (agent: ReturnType<typeof setup>): Message['parts'] => agent.state().messages.at(-1)?.parts;

describe('a permission card whose turn is over', () => {
  it('reads expired, with nothing waiting', async () => {
    const agent = setup(session(), [reply('r1', 'stopped', [card('c1')])]);
    await agent.start();
    expect(partsOf(agent)).toMatchObject([{ id: 'c1', status: 'expired', decision: null }]);
    expect(pendingParts(agent.state())).toEqual([]);
    expect(waitingItems(agent.state())).toEqual([]);
    agent.dispose();
  });

  it('negative control: the running reply’s own card is still pending and waits', async () => {
    const agent = setup(session('r1'), [reply('r1', 'streaming', [card('c1')])]);
    await agent.start();
    expect(partsOf(agent)).toMatchObject([{ id: 'c1', status: 'pending' }]);
    expect(waitingItems(agent.state()).map((item) => item.id)).toEqual(['c1']);
    agent.dispose();
  });

  it('answering a card the server no longer holds (404) expires it and says so', async () => {
    const gone = new ApiRequestError({ code: 'not_found', message: 'gone', retryable: false, requestId: '' });
    const agent = setup(
      session('r1'),
      [reply('r1', 'streaming', [card('c1')])],
      vi.fn(() => Promise.reject(gone)),
    );
    await agent.start();
    await agent.act({ kind: 'permission', requestId: 'c1', decision: 'allow_once' });
    expect(partsOf(agent)).toMatchObject([{ id: 'c1', status: 'expired' }]);
    expect(agent.state().notice).toEqual({ kind: 'cardExpired' });
    expect(agent.state().turnError).toBeNull();
    expect(waitingItems(agent.state())).toEqual([]);
    agent.dispose();
  });

  it('negative control: another failure stays a turn error and the card keeps waiting', async () => {
    const down = new ApiRequestError({ code: 'unavailable', message: 'down', retryable: true, requestId: '' });
    const agent = setup(
      session('r1'),
      [reply('r1', 'streaming', [card('c1')])],
      vi.fn(() => Promise.reject(down)),
    );
    await agent.start();
    await agent.act({ kind: 'permission', requestId: 'c1', decision: 'allow_once' });
    expect(partsOf(agent)).toMatchObject([{ id: 'c1', status: 'pending' }]);
    expect(agent.state().notice).toBeNull();
    expect(agent.state().turnError?.code).toBe('unavailable');
    agent.dispose();
  });
});
