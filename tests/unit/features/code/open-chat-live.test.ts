/**
 * Clicking a chat shows its words at once, and the newest click wins (2026-12-25): one slow chat never holds up the next one asked for.
 */
import { describe, expect, it, vi } from 'vitest';
import type { CodeSession, CursorPage, Message } from '../../../../src/api/contract/index.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import type { AgentController } from '../../../../src/features/code/state/agent.ts';
import { createWorkspaceAgent } from '../../../../src/features/code/state/chat-mode.ts';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';

const iso = '2026-12-25T12:00:00.000Z';
const session = (id: string): CodeSession => ({
  id,
  projectId: 'p1',
  title: id,
  permissionMode: 'ask',
  toolHost: 'server',
  toolsets: ['files'],
  status: 'idle',
  rules: { edits: false, commands: [], tools: [] },
  messageCount: 1,
  createdAt: iso,
  updatedAt: iso,
});
const pageOf = (id: string): CursorPage<Message> => ({
  data: [
    {
      id: `${id}:in`,
      conversationId: id,
      role: 'user',
      content: `In ${id}`,
      status: 'complete',
      position: 1,
      createdAt: iso,
    },
  ],
  prevCursor: null,
  nextCursor: null,
});

/** A workspace of the chats `slow` (never answers) and `quick`; `slow` is the one it opens with. */
function setup(): { readonly agent: AgentController; readonly answerSlow: () => void } {
  let answer: (page: CursorPage<Message>) => void = () => undefined;
  const slow = new Promise<CursorPage<Message>>((resolve) => (answer = resolve));
  const api = {
    listCodeSessions: vi.fn(() =>
      Promise.resolve({ data: [session('quick'), session('slow')], prevCursor: null, nextCursor: null }),
    ),
    getCodeSession: vi.fn((id: string) => Promise.resolve(session(id))),
    listCodeSessionMessages: vi.fn((id: string) => (id === 'slow' ? slow : Promise.resolve(pageOf(id)))),
  };
  const agent = createWorkspaceAgent({
    api: api as never,
    backend: {
      kind: 'server',
      projectId: `p-${String(Math.random())}`,
      toolHost: 'server',
      commandOutput: () => null,
      hostPermissions: null,
      restoreCheckpoint: null,
    } as unknown as CodeWorkspaceBackend,
    markdown: { openStream: vi.fn(), closeStream: vi.fn(), renderMessages: vi.fn(() => Promise.resolve()) },
    switches: codeWorkspaceSwitches('web'),
    permissionMode: 'ask',
  });
  return {
    agent,
    answerSlow: () => {
      answer(pageOf('slow'));
    },
  };
}

describe('opening a chat', () => {
  it('a click on another chat never waits for the one still loading, whose late answer changes nothing', async () => {
    const { agent, answerSlow } = setup();
    void agent.start();
    await Promise.resolve();
    expect(agent.state().status).toBe('loading');
    await agent.switchTo('quick');
    expect(agent.state().status).toBe('ready');
    expect(agent.state().session?.id).toBe('quick');
    expect(agent.state().messages.map((message) => message.content)).toEqual(['In quick']);
    answerSlow();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(agent.state().session?.id).toBe('quick');
    expect(agent.state().messages.map((message) => message.content)).toEqual(['In quick']);
  });

  it('back to the chat that was open while another still loads shows it again, never a page stuck loading', async () => {
    const { agent } = setup();
    void agent.start();
    await agent.switchTo('quick');
    void agent.switchTo('slow');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(agent.state().status).toBe('loading');
    await agent.switchTo('quick');
    expect(agent.state().status).toBe('ready');
    expect(agent.state().session?.id).toBe('quick');
  });
});
