/**
 * A chat's permission mode is its own (backlog permission-mode-leaks-between-chats, 2026-12-08: a chat the person never
 * put in Plan was in Plan after they switched to it from another chat that was). One controller serves every chat of a
 * project's workspace, and one host-permissions mode its local host: switching chats never changes either chat's mode,
 * what answers late for the chat that was left never lands on the one open now, and the host follows the open chat.
 */
import { describe, expect, it, vi } from 'vitest';
import type { CodeSession, CursorPage, PermissionMode } from '../../../../src/api/contract/index.ts';
import { createWorkspaceAgent } from '../../../../src/features/code/state/chat-mode.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';

const at = '2026-12-08T08:00:00.000Z';
const chat = (id: string, permissionMode: PermissionMode, toolHost: 'server' | 'client' = 'server'): CodeSession =>
  ({
    id,
    projectId: 'p1',
    title: id,
    permissionMode,
    toolHost,
    toolsets: [],
    status: 'open',
    rules: { edits: false, commands: [], tools: [] },
    messageCount: 0,
    createdAt: at,
    updatedAt: at,
  }) as unknown as CodeSession;

/** A promise the test settles when it wants (the server answering late). */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets every step that is not held back by the test finish (the fakes answer within one task). */
const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function setup(chats: Record<string, CodeSession>, kind: 'server' | 'local' = 'server') {
  const page = (data: readonly unknown[]) =>
    ({ data, prevCursor: null, nextCursor: null }) as unknown as CursorPage<never>;
  /** History reads the test holds back, by session id. */
  const held = new Map<string, ReturnType<typeof deferred<CursorPage<never>>>>();
  const api = {
    listCodeSessions: vi.fn(() => Promise.resolve(page([chats['A']]))),
    startCodeSession: vi.fn(),
    getCodeSession: vi.fn((id: string) => Promise.resolve(chats[id])),
    listCodeSessionMessages: vi.fn((id: string) => held.get(id)?.promise ?? Promise.resolve(page([]))),
    updateCodeSession: vi.fn(),
  };
  const hostModes: PermissionMode[] = [];
  const backend = {
    kind,
    projectId: 'p1',
    toolHost: kind === 'local' ? 'client' : 'server',
    startTurn: vi.fn(),
    commandOutput: () => null,
    hostPermissions: {
      subscribe: () => () => undefined,
      answer: vi.fn(() => Promise.resolve()),
      setMode: vi.fn((mode: PermissionMode) => {
        // As the desktop's local host (src/app/code/local/local-workspace.ts): it offers neither bypass nor auto.
        if (kind === 'local' && (mode === 'bypass' || mode === 'auto')) return Promise.resolve();
        hostModes.push(mode);
        return Promise.resolve();
      }),
    },
    restoreCheckpoint: null,
  } as unknown as CodeWorkspaceBackend;
  const agent = createWorkspaceAgent({
    api: api as never,
    backend,
    markdown: { openStream: vi.fn(), closeStream: vi.fn(), renderMessages: vi.fn(() => Promise.resolve()) },
    switches: codeWorkspaceSwitches('web'),
    permissionMode: 'ask',
  });
  const hold = (id: string) => {
    const next = deferred<CursorPage<never>>();
    held.set(id, next);
    return () => {
      held.delete(id);
      next.resolve(page([]));
    };
  };
  return { agent, api, hostModes, hold };
}

describe('a chat’s permission mode is its own', () => {
  it('switching from a chat in Plan leaves the other chat, and the host, in that chat’s own mode', async () => {
    const chats = { A: chat('A', 'ask'), B: chat('B', 'acceptEdits') };
    const { agent, api, hostModes } = setup(chats);
    await agent.start();
    api.updateCodeSession.mockImplementation((_id: string, patch: { permissionMode: PermissionMode }) => {
      chats.A = { ...chats.A, permissionMode: patch.permissionMode };
      return Promise.resolve(chats.A);
    });
    await agent.setMode('plan');
    expect(agent.state().session).toMatchObject({ id: 'A', permissionMode: 'plan' });
    await agent.switchTo('B');
    expect(agent.state().session).toMatchObject({ id: 'B', permissionMode: 'acceptEdits' });
    expect(hostModes.at(-1)).toBe('acceptEdits');
    expect(api.updateCodeSession).toHaveBeenCalledTimes(1);
  });

  it('a mode change the server answers after the person switched chats stays on the chat it was made in', async () => {
    const chats = { A: chat('A', 'ask'), B: chat('B', 'ask') };
    const { agent, api, hostModes } = setup(chats);
    await agent.start();
    const answer = deferred<CodeSession>();
    api.updateCodeSession.mockReturnValue(answer.promise);
    const changing = agent.setMode('plan');
    const switched = agent.switchTo('B');
    await settled();
    answer.resolve({ ...chats.A, permissionMode: 'plan' });
    await Promise.all([changing, switched]);
    expect(agent.state().session).toMatchObject({ id: 'B', permissionMode: 'ask' });
    expect(hostModes.at(-1)).toBe('ask');
  });

  it('a refused mode change answered after the switch leaves the open chat alone', async () => {
    const chats = { A: chat('A', 'plan'), B: chat('B', 'ask') };
    const { agent, api } = setup(chats);
    await agent.start();
    const answer = deferred<CodeSession>();
    api.updateCodeSession.mockReturnValue(answer.promise);
    const changing = agent.setMode('bypass');
    const switched = agent.switchTo('B');
    await settled();
    answer.reject({ code: 'forbidden', message: 'above the ceiling', requestId: 'r', retryable: false });
    await Promise.all([changing, switched]);
    expect(agent.state()).toMatchObject({ session: { id: 'B', permissionMode: 'ask' }, modeRefused: null });
  });

  it('the chat opened last is the one shown, with its own mode, however the earlier open answers', async () => {
    const chats = { A: chat('A', 'ask'), B: chat('B', 'ask'), C: chat('C', 'plan') };
    const { agent, hostModes, hold } = setup(chats);
    await agent.start();
    const releaseC = hold('C');
    const openingC = agent.switchTo('C');
    const openingB = agent.switchTo('B');
    await settled();
    releaseC();
    await Promise.all([openingC, openingB]);
    expect(agent.state().session).toMatchObject({ id: 'B', permissionMode: 'ask' });
    expect(hostModes.at(-1)).toBe('ask');
  });

  it('on a local host, switching to a chat in a mode the host cannot take leaves no other chat’s Plan on it', async () => {
    const chats = { A: chat('A', 'plan', 'client'), B: chat('B', 'auto', 'client') };
    const { agent, hostModes } = setup(chats, 'local');
    await agent.start();
    expect(hostModes.at(-1)).toBe('plan');
    await agent.switchTo('B');
    expect(agent.state().session).toMatchObject({ id: 'B', permissionMode: 'auto' });
    expect(hostModes.at(-1)).toBe('ask');
  });
});
