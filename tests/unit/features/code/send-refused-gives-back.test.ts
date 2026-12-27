/**
 * A message the server refuses before saying anything is never lost (2026-12-13): the words go back in the composer (\`prefill\`), the message
 * it showed leaves the conversation, and the error says why. Negative control: before, the words were dropped and the
 * conversation kept a message the server never had.
 */
import { describe, expect, it, vi } from 'vitest';
import type { CodeSession } from '../../../../src/api/contract/index.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import { createAgentController } from '../../../../src/features/code/state/agent.ts';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';

const iso = '2026-12-13T10:00:00.000Z';
const session: CodeSession = {
  id: 's1',
  projectId: 'p1',
  title: 'Chat',
  permissionMode: 'ask',
  toolHost: 'server',
  toolsets: [],
  status: 'idle',
  rules: { edits: false, commands: [], tools: [] },
  messageCount: 0,
  createdAt: iso,
  updatedAt: iso,
};

describe('a refused send', () => {
  it('gives the words back to the composer and leaves no message behind', async () => {
    const page = <T>(data: readonly T[]) => Promise.resolve({ data, prevCursor: null, nextCursor: null });
    const api = {
      listCodeSessions: vi.fn(() => page([session])),
      startCodeSession: vi.fn(),
      getCodeSession: vi.fn(() => Promise.resolve(session)),
      listCodeSessionMessages: vi.fn(() => page([])),
      updateCodeSession: vi.fn(() => Promise.resolve(session)),
    };
    const refusal = {
      code: 'validation' as const,
      message: 'This session is already answering.',
      retryable: false,
      requestId: 'r',
    };
    const backend = {
      kind: 'server',
      projectId: 'p1',
      toolHost: 'server',
      startTurn: vi.fn(() => ({
        docId: 'reply-1',
        done: Promise.resolve({ kind: 'error', error: refusal }),
        cancel: vi.fn(),
        detach: vi.fn(),
      })),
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
    await agent.start();
    await agent.send('please continue with the plan');
    await vi.waitFor(() => {
      expect(agent.state().running).toBe(false);
    });
    expect(agent.state().prefill).toBe('please continue with the plan');
    expect(agent.state().messages).toEqual([]);
    expect(agent.state().turnError?.message).toBe('This session is already answering.');
    agent.dispose();
  });
});
