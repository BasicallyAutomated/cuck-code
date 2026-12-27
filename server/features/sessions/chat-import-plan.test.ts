/**
 * The plan of a Chat-tab conversation as a session's turns (./chat-import-plan.ts, one chat step 14e), pure: a tree
 * with a regenerated reply, an edited message and a conversation that went on from an old version.
 */
import { describe, expect, it } from 'vitest';
import { IMPORT_LEFT_BY, planChatImport, type ChatImportMessage } from './chat-import-plan.ts';

let clock = 0;
const message = (
  id: string,
  role: 'user' | 'assistant',
  parentId: string | null,
  onPath: boolean,
  activeChildId: string | null = null,
): ChatImportMessage => ({
  id,
  parentId,
  activeChildId,
  onPath,
  role,
  content: `${id} words`,
  status: 'complete',
  model: role === 'assistant' ? 'm' : null,
  thinking: '',
  feedback: null,
  createdAt: (clock += 1000),
});

describe('planChatImport', () => {
  // u1 → a1 → { u2 → { a2 (old) → u4 → a4, a2b (shown) }, u2e (an edit, not shown) → a3 }; u5 nothing answered.
  const messages = [
    message('u1', 'user', null, true, 'a1'),
    message('a1', 'assistant', 'u1', true, 'u2'),
    message('u2', 'user', 'a1', true, 'a2b'),
    message('a2', 'assistant', 'u2', false, 'u4'),
    message('u4', 'user', 'a2', false, 'a4'),
    message('a4', 'assistant', 'u4', false),
    message('u2e', 'user', 'a1', false, 'a3'),
    message('a3', 'assistant', 'u2e', false),
    message('a2b', 'assistant', 'u2', true, 'u5'),
    message('u5', 'user', 'a2b', true),
  ];
  const plan = planChatImport(messages, new Map([['a2b', 'turn-ran']]), ':root');
  const byId = new Map(plan.map((turn) => [turn.id, turn]));

  it('makes one turn per reply (the one it ran as, when it ran) and one for words nothing answered', () => {
    expect(plan.map((turn) => turn.id)).toEqual(['a1', 'a2', 'turn-ran', 'a4', 'a3', 'u5']);
    expect(byId.get('turn-ran')).toMatchObject({ existing: true, onPath: true, parentTurnId: 'a1', leftBy: null });
    expect(byId.get('a1')).toMatchObject({ existing: false, onPath: true, parentTurnId: ':root' });
    expect(byId.get('u5')).toMatchObject({ reply: null, onPath: true, parentTurnId: 'turn-ran' });
  });

  it('makes a regenerate and an edit other versions of the same message, off the conversation', () => {
    for (const id of ['a2', 'a3', 'turn-ran']) expect(byId.get(id)?.parentTurnId).toBe('a1');
    expect(byId.get('a2')?.onPath).toBe(false);
    expect(byId.get('a3')?.onPath).toBe(false);
    expect(byId.get('a2')?.leftBy?.startsWith(IMPORT_LEFT_BY)).toBe(true);
    expect(byId.get('a2')?.leftBy).not.toBe(byId.get('a3')?.leftBy);
  });

  it('keeps what followed an old version with it (one leftBy), so switching back brings it back', () => {
    expect(byId.get('a4')).toMatchObject({ parentTurnId: 'a2', onPath: false });
    expect(byId.get('a4')?.leftBy).toBe(byId.get('a2')?.leftBy);
  });
});
