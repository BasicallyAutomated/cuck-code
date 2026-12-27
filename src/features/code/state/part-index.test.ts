import { describe, expect, it } from 'vitest';
import type { Message, MessagePart } from '../../../api/contract/index.ts';
import { isAgentPartType } from '../../../api/contract/index.ts';
import { agentParts, compactionsOf, expireStaleCards } from './agent.ts';
import { hasPartOfType, partsOfType } from './part-index.ts';

const parts: MessagePart[] = [
  { type: 'text', text: 'Looking.' },
  { type: 'tool_call', id: 'c1', name: 'Bash', input: '{}' },
  { type: 'tool_result', toolCallId: 'c1', output: 'ok', isError: false },
  {
    type: 'checkpoint',
    id: 'k1',
    checkpointId: 'cp1',
    label: 'before',
    files: [],
    createdAt: '2026-11-30T00:00:00Z',
    restoredAt: null,
  },
  { type: 'text', text: 'Done.' },
] as MessagePart[];

const reply = (with_: readonly MessagePart[]): Message => ({
  id: 'r1',
  conversationId: 's1',
  role: 'assistant',
  content: '',
  status: 'complete',
  position: 2,
  createdAt: '2026-11-30T00:00:00Z',
  parts: with_,
});

describe('the part index of a message', () => {
  it('answers what a pass over the parts answers', () => {
    const message = reply(parts);
    expect(agentParts(message)).toEqual(parts.filter((part) => isAgentPartType(part.type)));
    expect(partsOfType(message, 'text')).toEqual(parts.filter((part) => part.type === 'text'));
    expect(hasPartOfType(message, 'checkpoint')).toBe(true);
    expect(hasPartOfType(message, 'compaction')).toBe(false);
    expect(compactionsOf(message)).toEqual([]);
    expect(agentParts(reply([]))).toEqual([]);
  });

  it('works a parts array out once, and a changed array (a new one) again', () => {
    const message = reply(parts);
    // A copy of the message with the same parts (the controller spreads messages) shares the answer.
    expect(agentParts({ ...message, content: 'x' })).toBe(agentParts(message));
    const changed = reply([
      ...parts,
      { type: 'compaction', id: 'z', summary: 's', createdAt: '' } as unknown as MessagePart,
    ]);
    expect(partsOfType(changed, 'compaction')).toHaveLength(1);
    expect(partsOfType(message, 'compaction')).toHaveLength(0);
  });

  it('keeps expiring a stale card on a turn that is over', () => {
    const card = { type: 'permission_request', id: 'p1', status: 'pending' } as unknown as MessagePart;
    const messages = [reply([card])];
    const out = expireStaleCards({ running: false, messages });
    expect(out).not.toBe(messages);
    expect(out[0]?.parts?.[0]).toMatchObject({ status: 'expired' });
    // Nothing to expire: the same array back.
    expect(expireStaleCards({ running: false, messages: out })).toBe(out);
  });
});
