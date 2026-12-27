import { describe, expect, it } from 'vitest';
import { crossTreeRefusal, type SubagentPlace, type TreeSession } from './session-tree.ts';

const session = (id: string, parentId: string | null, title = id): TreeSession => ({
  id,
  title,
  parentId,
  projectId: 'p',
  status: 'idle',
});

/** chat-b → worker-b → nested-b; chat-a is another tree's top. */
const workerB = session('worker-b', 'chat-b', 'Engine worker');
const chatB = session('chat-b', null, 'Game engine work');
const nested: SubagentPlace = { session: session('nested-b', 'worker-b', 'Nested'), parents: [workerB, chatB] };
const worker: SubagentPlace = { session: workerB, parents: [chatB] };

describe('reaching a subagent', () => {
  it('a parent reaches its own subagents, at any depth below it', () => {
    expect(crossTreeRefusal('chat-b', worker)).toBeNull();
    expect(crossTreeRefusal('chat-b', nested)).toBeNull();
    expect(crossTreeRefusal('worker-b', nested)).toBeNull();
  });

  it('another agent is refused, told to ask the subagent’s parent', () => {
    const refusal = crossTreeRefusal('chat-a', worker);
    expect(refusal).toContain('is a subagent of “Game engine work” (session chat-b), not one of yours');
    expect(refusal).toContain('send_message to chat-b');
  });

  it('a parent that is itself a subagent sends the request to the chat at the top of its tree', () => {
    const refusal = crossTreeRefusal('chat-a', nested);
    expect(refusal).toContain('is a subagent of “Engine worker” (session worker-b)');
    expect(refusal).toContain('itself a subagent of the chat “Game engine work” (session chat-b)');
    expect(refusal).toContain('send_message to chat-b');
  });

  it('a sibling worker is another agent’s subagent too', () => {
    expect(crossTreeRefusal('other-worker-of-b', worker)).not.toBeNull();
  });
});
