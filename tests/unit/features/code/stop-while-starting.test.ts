/**
 * Stop pressed while the reply is still starting (2026-12-08, the owner: Stop did nothing during "Starting Claude
 * Code…"): the store has the turn the moment the message is sent, before the server says anything, so the Stop reaches
 * the backend's cancel at once (the worker then tells the server by the reply's own id: ../../api/
 * http-backend-early-stop.test.ts), and the turn shows ended as soon as its stream does.
 */
import { describe, expect, it, vi } from 'vitest';
import type { CodeSession, CursorPage, StreamOutcome } from '../../../../src/api/contract/index.ts';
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
  status: 'idle',
  rules: { edits: false, commands: [], tools: [] },
  messageCount: 0,
  createdAt: '2026-12-08T08:00:00.000Z',
  updatedAt: '2026-12-08T08:00:00.000Z',
};

function setup() {
  const page = (data: readonly unknown[]): CursorPage<never> =>
    ({ data, prevCursor: null, nextCursor: null }) as unknown as CursorPage<never>;
  const api = {
    forkCodeSession: vi.fn(),
    startCodeSession: vi.fn(),
    updateCodeSession: vi.fn(),
    rewindCodeSession: vi.fn(),
    actOnCodePart: vi.fn(),
    listCodeSessions: vi.fn(() => Promise.resolve(page([SESSION]))),
    getCodeSession: vi.fn(() => Promise.resolve(SESSION)),
    listCodeSessionMessages: vi.fn(() => Promise.resolve(page([]))),
    steerCodeMessage: vi.fn(),
    sendCodeMessage: vi.fn(),
  };
  let end: (outcome: StreamOutcome) => void = () => undefined;
  const cancel = vi.fn(() => {
    // The worker drops the request (and tells the server): the stream ends `cancelled`.
    end({
      kind: 'error',
      error: {
        code: 'cancelled',
        message: 'cancelled before the response started',
        retryable: false,
        requestId: 'req-1',
      },
      partial: null,
    });
  });
  const startTurn = vi.fn(() => ({
    docId: 'r1',
    done: new Promise<StreamOutcome>((resolve) => {
      end = resolve;
    }),
    cancel,
    detach: () => undefined,
  }));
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
  return { agent, startTurn, cancel };
}

describe('Stop while the reply is still starting', () => {
  it('reaches the backend’s cancel before the server said anything, and the turn ends', async () => {
    const { agent, startTurn, cancel } = setup();
    await agent.start();
    const sent = agent.send('go');
    // Starting: the message is out, nothing has come back (no `message.created`, no activity).
    expect(agent.state().running).toBe(true);
    expect(startTurn).toHaveBeenCalledTimes(1);
    agent.stop();
    expect(cancel).toHaveBeenCalledTimes(1);
    await sent;
    expect(agent.state().running).toBe(false);
    expect(agent.state().turnError).toBeNull();
    agent.dispose();
  });
});
