/** `/clear` on the client (design notes 2026-12-02 § C): the one command table, the controller, the divider's place. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import type { Message } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import { runChatCommand } from '../../../../src/app/chat-surface/composer/commands.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import { createServerWorkspace } from '../../../../src/features/code/backend/server-backend.ts';
import { createAgentController } from '../../../../src/features/code/state/agent.ts';
import { clearedSplit } from '../../../../src/features/code/views/sessions/use-session-lifecycle.ts';
import { codeCommands } from '../../../../src/features/code/views/tools/code-commands.ts';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';

afterEach(cleanup);

function setupApi() {
  const handle = createInProcessApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  return { handle, api: handle.client };
}

describe('/clear', () => {
  it('runs from the one command table on a Code session, and not while a reply runs', () => {
    const clear = vi.fn(() => Promise.resolve());
    const handlers = (running: boolean) =>
      codeCommands({
        agent: { setMode: vi.fn(), send: vi.fn(), rewind: vi.fn(), clear },
        running,
        messages: [],
        backendKind: 'server',
        compact: () => false,
        tool: () => false,
        loop: () => false,
        closePlan: () => undefined,
      });
    expect(runChatCommand({ id: 'session.clear', text: '' } as never, handlers(true))).toBe(false);
    expect(clear).not.toHaveBeenCalled();
    expect(runChatCommand({ id: 'session.clear', text: '' } as never, handlers(false))).toBe(true);
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it('clears the open session and reloads it with clearedAt set', async () => {
    const { handle, api } = setupApi();
    const agent = createAgentController({
      api,
      backend: createServerWorkspace({ api, projectId: SAMPLE_PROJECT_ID, languageServer: true }),
      markdown: { openStream: vi.fn(), closeStream: vi.fn(), renderMessages: vi.fn(() => Promise.resolve()) },
      switches: codeWorkspaceSwitches('web'),
      permissionMode: 'ask',
    });
    await agent.start();
    const id = agent.state().session?.id ?? '';
    await agent.clear();
    expect(agent.state().session?.id).toBe(id);
    expect(agent.state().session?.clearedAt).toEqual(expect.any(String));
    agent.dispose();
    handle.dispose();
  });

  it('puts the divider after the last message from before the clear', () => {
    const at = (createdAt: string) => ({ createdAt }) as Message;
    const messages = [at('2026-12-01T10:00:00.000Z'), at('2026-12-01T10:01:00.000Z'), at('2026-12-01T11:00:00.000Z')];
    expect(clearedSplit({ clearedAt: '2026-12-01T10:30:00.000Z' }, messages)).toBe(2);
    expect(clearedSplit({ clearedAt: null }, messages)).toBeNull();
    expect(clearedSplit({ clearedAt: '2026-12-01T09:00:00.000Z' }, messages)).toBeNull();
    expect(clearedSplit({ clearedAt: '2026-12-01T12:00:00.000Z' }, messages)).toBe(3);
  });
});
