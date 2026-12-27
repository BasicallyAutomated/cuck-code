/**
 * Messenger mode's pure helpers (src/features/chat/messenger/reducers.ts) and stores (…/stores.ts): reactions,
 * tombstones, list summaries, receipts → delivery, the unread divider, grouping and day breaks, handles, typing
 * timeouts, presence and receipt stores.
 */
import { describe, expect, it, vi } from 'vitest';
import type { ConversationSummary, CursorPage, Message } from '../../../../src/api/contract/index.ts';
import {
  deliveryFrom,
  firstUnread,
  handleOf,
  mergeRecord,
  patchSummary,
  startsDay,
  startsGroup,
  toggleReaction,
  tombstoneOf,
  upsertSummary,
  withReactions,
  type ConversationPages,
} from '../../../../src/features/chat/messenger/reducers.ts';
import {
  ConnectionStore,
  ReceiptStore,
  TYPING_TIMEOUT_MS,
  TypingStore,
} from '../../../../src/features/chat/messenger/stores.ts';

const message = (position: number, author: string, at: string, extra: Partial<Message> = {}): Message => ({
  id: `m${String(position)}`,
  conversationId: 'c',
  role: 'user',
  author: { kind: 'user', id: author },
  content: `text ${String(position)}`,
  status: 'complete',
  position,
  createdAt: at,
  ...extra,
});

const summary = (id: string, updatedAt: string, extra: Partial<ConversationSummary> = {}): ConversationSummary => ({
  id,
  kind: 'direct',
  title: id,
  preview: '',
  updatedAt,
  messageCount: 1,
  participants: [],
  unreadCount: 0,
  pinned: false,
  lastReadMessageId: null,
  ...extra,
});

const pages = (...data: ConversationSummary[][]): ConversationPages => ({
  pages: data.map((items): CursorPage<ConversationSummary> => ({ data: items, prevCursor: null, nextCursor: null })),
  pageParams: data.map(() => null),
});

describe('reactions', () => {
  it('adds, counts and removes the user’s reaction, most used first', () => {
    const start = [
      { emoji: '👍', count: 1, reactedByMe: false },
      { emoji: '🎉', count: 1, reactedByMe: false },
    ];
    const party = toggleReaction(start, '🎉', true);
    expect(party).toEqual([
      { emoji: '🎉', count: 2, reactedByMe: true },
      { emoji: '👍', count: 1, reactedByMe: false },
    ]);
    // Equal counts keep the order they had.
    expect(toggleReaction(party, '🎉', false)).toEqual([
      { emoji: '🎉', count: 1, reactedByMe: false },
      { emoji: '👍', count: 1, reactedByMe: false },
    ]);
    expect(toggleReaction(undefined, '🙏', true)).toEqual([{ emoji: '🙏', count: 1, reactedByMe: true }]);
    expect(toggleReaction([{ emoji: '🙏', count: 1, reactedByMe: true }], '🙏', false)).toEqual([]);
  });

  it('is a no-op (same array) when nothing changes', () => {
    const current = [{ emoji: '👍', count: 2, reactedByMe: true }];
    expect(toggleReaction(current, '👍', true)).toBe(current);
    expect(toggleReaction(current, '🎉', false)).toBe(current);
  });

  it('withReactions drops the key when there are none', () => {
    const plain = message(1, 'a', '2026-01-01T10:00:00Z');
    expect(
      'reactions' in withReactions({ ...plain, reactions: [{ emoji: '👍', count: 1, reactedByMe: true }] }, []),
    ).toBe(false);
  });
});

describe('tombstones', () => {
  it('keep the place, author and time, and nothing that was said', () => {
    const quoted = message(3, 'a', '2026-01-01T10:00:00Z', {
      replyToId: 'm1',
      reactions: [{ emoji: '👍', count: 1, reactedByMe: true }],
      parts: [{ type: 'text', text: 'x' }],
    });
    const gone = tombstoneOf(quoted, '2026-01-02T00:00:00Z');
    expect(gone).toMatchObject({
      id: 'm3',
      position: 3,
      author: quoted.author,
      content: '',
      deletedAt: '2026-01-02T00:00:00Z',
    });
    expect(gone.reactions).toBeUndefined();
    expect(gone.replyToId).toBeUndefined();
    expect(tombstoneOf(gone, 'later')).toBe(gone);
  });
});

describe('list summaries', () => {
  it('a changed conversation moves to the newest end of the first page; a new one joins it', () => {
    const data = pages([summary('b', '2'), summary('a', '3')], [summary('c', '1')]);
    const moved = upsertSummary(data, summary('c', '9', { unreadCount: 2 }), { insertIfMissing: false });
    expect(moved?.pages.map((page) => page.data.map((item) => item.id))).toEqual([['b', 'a', 'c'], []]);
    expect(upsertSummary(data, summary('z', '9'), { insertIfMissing: false })).toBe(data);
    expect(upsertSummary(data, summary('z', '9'), { insertIfMissing: true })?.pages[0]?.data.at(-1)?.id).toBe('z');
    expect(upsertSummary(undefined, summary('z', '9'), { insertIfMissing: true })).toBeUndefined();
  });

  it('a record takes a newer summary, keeping its participants array when they did not change', () => {
    const people = [
      { id: 'p', kind: 'user', displayName: 'P', avatarUrl: null, presence: 'online', role: 'member' },
    ] as const;
    const record = { ...summary('a', '1', { participants: people }), createdAt: '0' };
    const merged = mergeRecord(record, summary('a', '2', { participants: [{ ...people[0] }] }));
    expect(merged).toMatchObject({ updatedAt: '2', createdAt: '0' });
    expect(merged?.participants).toBe(record.participants);
    const changed = mergeRecord(record, summary('a', '3', { participants: [{ ...people[0], presence: 'away' }] }));
    expect(changed?.participants).not.toBe(record.participants);
    expect(mergeRecord(undefined, summary('a', '1'))).toBeUndefined();
  });

  it('patches one summary in place, or returns the same data', () => {
    const data = pages([summary('a', '1', { unreadCount: 3 })]);
    const patched = patchSummary(data, 'a', (item) => ({ ...item, unreadCount: 0 }));
    expect(patched?.pages[0]?.data[0]?.unreadCount).toBe(0);
    expect(patchSummary(data, 'nope', (item) => item)).toBe(data);
  });
});

describe('receipts → delivery', () => {
  const positions: Record<string, number> = { m3: 3, m4: 4, m5: 5 };
  const positionOf = (id: string) => positions[id];

  it('read by those whose marker reached it, else delivered, else sent', () => {
    const markers = [
      { personId: 'p1', readMessageId: 'm5', deliveredMessageId: 'm5' },
      { personId: 'p2', readMessageId: 'm3', deliveredMessageId: 'm5' },
    ];
    expect(deliveryFrom(5, markers, positionOf)).toEqual({ state: 'read', readBy: ['p1'] });
    expect(deliveryFrom(5, [{ personId: 'p2', readMessageId: 'm3', deliveredMessageId: 'm5' }], positionOf)).toEqual({
      state: 'delivered',
      readBy: [],
    });
    expect(deliveryFrom(5, [{ personId: 'p2', readMessageId: null, deliveredMessageId: 'm4' }], positionOf)).toEqual({
      state: 'sent',
      readBy: [],
    });
    // A marker the client cannot place is older than everything it has.
    expect(
      deliveryFrom(5, [{ personId: 'p3', readMessageId: 'old', deliveredMessageId: 'old' }], positionOf).state,
    ).toBe('sent');
  });
});

describe('the timeline', () => {
  const day = '2026-03-14T';
  it('groups one author’s messages within five minutes; a new day or author starts a group', () => {
    const a1 = message(1, 'a', `${day}10:00:00`);
    const a2 = message(2, 'a', `${day}10:03:00`);
    const a3 = message(3, 'a', `${day}10:09:00`);
    const b4 = message(4, 'b', `${day}10:09:30`);
    expect(startsGroup(undefined, a1, 'me')).toBe(true);
    expect(startsGroup(a1, a2, 'me')).toBe(false);
    expect(startsGroup(a2, a3, 'me')).toBe(true);
    expect(startsGroup(a3, b4, 'me')).toBe(true);
    const nextDay = message(5, 'b', '2026-03-15T10:10:00');
    expect(startsDay(b4, nextDay)).toBe(true);
    expect(startsGroup(b4, { ...nextDay, createdAt: '2026-03-15T00:00:30' }, 'me')).toBe(true);
    expect(startsDay(a1, a2)).toBe(false);
    // After a deleted message the next one shows its author again.
    expect(startsGroup({ ...a1, deletedAt: `${day}10:01:00` }, a2, 'me')).toBe(true);
  });

  it('the unread divider goes before the n-th newest message someone else wrote', () => {
    const rows = [
      message(1, 'a', `${day}10:00:00`),
      message(2, 'me', `${day}10:01:00`),
      message(3, 'a', `${day}10:02:00`),
      message(4, 'me', `${day}10:03:00`),
      message(5, 'a', `${day}10:04:00`),
    ];
    const of = (row: Message) => row;
    expect(firstUnread(rows, of, 2, 'me')?.id).toBe('m3');
    expect(firstUnread(rows, of, 0, 'me')).toBeNull();
    expect(firstUnread(rows, of, 9, 'me')).toBeNull();
  });

  it('handles are first names without accents', () => {
    expect(handleOf('Mateo García')).toBe('mateo');
    expect(handleOf('  Zoë   Ng ')).toBe('zoe');
    expect(handleOf('Fatima Al-Sayed')).toBe('fatima');
  });
});

describe('stores', () => {
  it('typing: most recent first, refreshed by repeats, gone after the timeout or an off', () => {
    vi.useFakeTimers();
    try {
      const store = new TypingStore();
      const heard = vi.fn();
      store.subscribe('c', heard);
      store.set('c', 'a', true);
      store.set('c', 'b', true);
      expect(store.typing('c')).toEqual(['b', 'a']);
      const before = store.typing('c');
      store.set('c', 'b', true);
      expect(store.typing('c')).toBe(before);
      vi.advanceTimersByTime(TYPING_TIMEOUT_MS - 1);
      store.set('c', 'a', true);
      vi.advanceTimersByTime(2);
      expect(store.typing('c')).toEqual(['a']);
      store.stopped('c', 'a');
      expect(store.typing('c')).toEqual([]);
      expect(store.typing('other')).toEqual([]);
      expect(heard).toHaveBeenCalledTimes(5);
      store.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('receipts: reading implies delivery; unchanged markers notify nobody', () => {
    const store = new ReceiptStore();
    const heard = vi.fn();
    store.subscribe('c', heard);
    store.move('c', 'p', 'delivered', 'm2');
    store.move('c', 'p', 'read', 'm3');
    expect(store.receipts('c').get('p')).toEqual({ personId: 'p', readMessageId: 'm3', deliveredMessageId: 'm3' });
    store.move('c', 'p', 'read', 'm3');
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('connection: offline only after the grace period of a lost connection', () => {
    vi.useFakeTimers();
    try {
      const store = new ConnectionStore();
      store.set('open');
      store.set('reconnecting');
      expect(store.online).toBe(false);
      expect(store.offline).toBe(false);
      vi.advanceTimersByTime(2_000);
      expect(store.offline).toBe(true);
      store.set('open');
      expect(store.offline).toBe(false);
      expect(store.online).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
