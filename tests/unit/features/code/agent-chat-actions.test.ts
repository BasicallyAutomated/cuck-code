/**
 * The agent chat's own actions on the session controller: edit (the composer's prefill), resend (stopping a turn that
 * runs), regenerate (rewind, then the words again), retry after a failure, fork from a message (a new session of the
 * same project, opened). Against fakes of the sessions api, so each is seen as the call it makes.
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

const at = '2026-11-24T08:00:00.000Z';
const SESSION = {
  id: 's1',
  projectId: 'p1',
  title: 'Session',
  permissionMode: 'ask',
  toolHost: 'server',
  toolsets: [],
  status: 'open',
  rules: { edits: false, commands: [], tools: [] },
  messageCount: 2,
  createdAt: at,
  updatedAt: at,
} as unknown as CodeSession;
const FORKED = { ...SESSION, id: 's2' } as CodeSession;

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
const HISTORY = [message('t1:in', 'user', 'fix it', 1), message('t1', 'assistant', 'done', 2)];

function setup() {
  const turns: { content: string; cancel: ReturnType<typeof vi.fn>; finish: (o: StreamOutcome) => void }[] = [];
  const startTurn = vi.fn(
    (_id: string, request: { content: string }, _onEvent: (event: StreamLifecycleEvent) => void) => {
      const cancel = vi.fn();
      let finish: (o: StreamOutcome) => void = () => undefined;
      const done = new Promise<StreamOutcome>((resolve) => (finish = resolve));
      const entry = {
        content: request.content,
        cancel: cancel.mockImplementation(() => {
          finish({
            kind: 'error',
            error: { code: 'cancelled', message: 'x', requestId: 'r', retryable: false },
          } as never);
        }),
        finish,
      };
      turns.push(entry);
      return { docId: 'd', done, cancel };
    },
  );
  const page = (data: readonly unknown[]) =>
    ({ data, prevCursor: null, nextCursor: null }) as unknown as CursorPage<never>;
  const api = {
    listCodeSessions: vi.fn(() => Promise.resolve(page([SESSION]))),
    startCodeSession: vi.fn(),
    getCodeSession: vi.fn((id: string) => Promise.resolve(id === 's2' ? FORKED : SESSION)),
    listCodeSessionMessages: vi.fn(() => Promise.resolve(page(HISTORY))),
    updateCodeSession: vi.fn(),
    actOnCodePart: vi.fn(),
    rewindCodeSession: vi.fn(() => Promise.resolve({ restored: [], deleted: [], messages: [] })),
    forkCodeSession: vi.fn(() =>
      Promise.resolve({ sessionId: 's2', title: 'Fork', mode: 'ask', lowered: false, turns: 1, steps: 0 }),
    ),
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
  return { agent, api, startTurn, turns };
}

describe('the agent chat actions', () => {
  it('prefills the composer for edit and resend', async () => {
    const { agent } = setup();
    await agent.start();
    agent.prefill('fix it better');
    expect(agent.state().prefill).toBe('fix it better');
  });

  it('forks from a reply into a new session of the same project and opens it', async () => {
    const { agent, api } = setup();
    await agent.start();
    expect(await agent.fork('t1')).toBe(true);
    expect(api.forkCodeSession).toHaveBeenCalledWith('s1', { turnId: 't1', stepIndex: null });
    expect(agent.state().session?.id).toBe('s2');
  });

  it('forks from the person’s words at the turn before them, and cannot at the first', async () => {
    const { agent, api } = setup();
    await agent.start();
    expect(await agent.fork('t1:in')).toBe(false);
    expect(api.forkCodeSession).not.toHaveBeenCalled();
  });

  it('resends unchanged as a new message, and stops a running turn first', async () => {
    const { agent, startTurn, turns } = setup();
    await agent.start();
    void agent.send('first');
    expect(agent.state().running).toBe(true);
    void agent.resend('first');
    await vi.waitFor(() => {
      expect(startTurn).toHaveBeenCalledTimes(2);
    });
    expect(turns[0]?.cancel).toHaveBeenCalledTimes(1);
    expect(turns[1]?.content).toBe('first');
  });

  it('regenerates by rewinding the turn, then asking the same words', async () => {
    const { agent, api, turns } = setup();
    await agent.start();
    void agent.regenerate('t1');
    await vi.waitFor(() => {
      expect(turns).toHaveLength(1);
    });
    expect(api.rewindCodeSession).toHaveBeenCalledWith('s1', 't1');
    expect(agent.state().messages.map((m) => m.role)).toEqual(['user']);
    expect(turns[0]?.content).toBe('fix it');
  });

  it('retries after a failure by sending the last words again', async () => {
    const { agent, turns } = setup();
    await agent.start();
    void agent.retry();
    await vi.waitFor(() => {
      expect(turns).toHaveLength(1);
    });
    expect(turns[0]?.content).toBe('fix it');
  });
});
