/**
 * The chat strip's order (`orderChatStrip`, the server's and the page's), its answer's tolerance of a state this app
 * does not know (a newer server must not fail the whole list), and the mock's paging (the server's semantics).
 */
import { describe, expect, it } from 'vitest';
import { chatStripRank, orderChatStrip, type CodeChatStripEntry } from '../../../../src/api/contract/index.ts';
import { pageChatStrip } from '../../../../src/api/worker/mock/code-chat-strip.ts';
import { listCodeChatStripResultSchema } from '../../../../src/api/worker/http/code.ts';

const chat = (sessionId: string, status: string, minute: number, unseen = false): CodeChatStripEntry => ({
  sessionId,
  projectId: 'p-1',
  projectName: 'Alpha',
  projectless: false,
  title: sessionId,
  status,
  activityAt: new Date(Date.UTC(2026, 10, 29, 12, minute)).toISOString(),
  unseen,
});

describe('the chat strip’s order', () => {
  it('puts running chats first, then those waiting on the person, then the newest activity', () => {
    const input = [
      chat('idle-old', 'idle', 1),
      chat('waiting-old', 'waiting', 2),
      chat('idle-new', 'idle', 50, true),
      chat('running-old', 'running', 3),
      chat('waiting-new', 'waiting', 40),
      chat('running-new', 'running', 30),
    ];
    const before = input.map((one) => one.sessionId);
    expect(orderChatStrip(input).map((one) => one.sessionId)).toEqual([
      'running-new',
      'running-old',
      'waiting-new',
      'waiting-old',
      'idle-new',
      'idle-old',
    ]);
    // A new array: the input keeps its order.
    expect(input.map((one) => one.sessionId)).toEqual(before);
  });

  it('sorts a state it does not know last, after idle, newest first among them', () => {
    expect(chatStripRank('running')).toBeLessThan(chatStripRank('waiting'));
    expect(chatStripRank('waiting')).toBeLessThan(chatStripRank('idle'));
    expect(chatStripRank('idle')).toBeLessThan(chatStripRank('dreaming'));
    const ordered = orderChatStrip([
      chat('future-a', 'dreaming', 59),
      chat('idle', 'idle', 0),
      chat('future-b', 'queued', 58),
      chat('running', 'running', 0),
    ]);
    expect(ordered.map((one) => one.sessionId)).toEqual(['running', 'idle', 'future-a', 'future-b']);
  });

  it('breaks a tie of state and time by id, so the order is total', () => {
    const ordered = orderChatStrip([chat('a', 'idle', 5), chat('c', 'idle', 5), chat('b', 'idle', 5)]);
    expect(ordered.map((one) => one.sessionId)).toEqual(['c', 'b', 'a']);
  });
});

describe('the chat strip’s answer', () => {
  it('parses a state it does not know instead of failing the whole list', () => {
    const answer = { chats: [chat('s-1', 'dreaming', 1), chat('s-2', 'idle', 2)], total: 2, nextCursor: null };
    const parsed = listCodeChatStripResultSchema.safeParse(answer);
    expect(parsed.success).toBe(true);
    expect(orderChatStrip(parsed.data?.chats ?? []).map((one) => one.sessionId)).toEqual(['s-2', 's-1']);
  });
});

describe('the mock’s chat strip paging', () => {
  it('pages in the strip’s order by cursor, every chat once', () => {
    const entries = Array.from({ length: 7 }, (_, index) =>
      chat(`s-${String(index)}`, index === 3 ? 'running' : 'idle', index),
    );
    const first = pageChatStrip(entries, { limit: 3 });
    expect(first.total).toBe(7);
    expect(first.chats.map((one) => one.sessionId)).toEqual(['s-3', 's-6', 's-5']);
    const ids = [...first.chats.map((one) => one.sessionId)];
    let cursor = first.nextCursor;
    while (cursor !== null) {
      const page = pageChatStrip(entries, { limit: 3, before: cursor });
      ids.push(...page.chats.map((one) => one.sessionId));
      cursor = page.nextCursor;
    }
    expect(ids).toEqual(['s-3', 's-6', 's-5', 's-4', 's-2', 's-1', 's-0']);
    expect(() => pageChatStrip(entries, { before: 'nope' })).toThrow();
  });
});
