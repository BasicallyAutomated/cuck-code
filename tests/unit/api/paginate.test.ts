/**
 * Cursor pagination semantics (src/mocks/paginate.ts) — the contract's reference behavior — and the
 * refetch-window guarantee with a real TanStack InfiniteQueryObserver over the MockBackend.
 */
import { InfiniteQueryObserver, QueryClient, type InfiniteData } from '@tanstack/react-query';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_PAGE_LIMIT, type CursorPage, type Message, type PageQuery } from '../../../src/api/contract/index.ts';
import { MockBackend } from '../../../src/api/worker/mock-backend.ts';
import { withClient } from './backend-client.ts';
import { MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { arraySequence, decodeCursor, encodeCursor, paginate, type Sequence } from '../../../src/mocks/paginate.ts';
import { DEFAULT_SCENARIO } from '../../../src/mocks/scenario.ts';

interface Item {
  readonly id: string;
  readonly n: number;
}

const items = (count: number): Item[] => Array.from({ length: count }, (_, i) => ({ id: `i${String(i)}`, n: i * 10 }));
const sequenceOf = (list: readonly Item[]): Sequence<Item> => arraySequence(list, (item) => [item.n, item.id]);

function page(list: readonly Item[], query: PageQuery): CursorPage<Item> {
  const result = paginate(sequenceOf(list), query);
  if (!result.ok) throw new Error(`invalid query: ${result.problem}`);
  return result.page;
}

describe('paginate', () => {
  it('without a cursor returns the newest `limit` items, ascending', () => {
    const list = items(25);
    const newest = page(list, { limit: 10 });
    expect(newest.data).toEqual(list.slice(15));
    expect(newest.nextCursor).toBeNull();
    expect(newest.prevCursor).not.toBeNull();
  });

  it('an empty collection is one empty page with both cursors null', () => {
    expect(page([], { limit: 10 })).toEqual({ data: [], prevCursor: null, nextCursor: null });
  });

  it('walks back to the oldest item and forward again, visiting every item exactly once', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 230 }), fc.integer({ min: 1, max: 40 }), (count, limit) => {
        const list = items(count);
        const backwards: Item[] = [];
        let current = page(list, { limit });
        backwards.unshift(...current.data);
        while (current.prevCursor !== null) {
          current = page(list, { limit, before: current.prevCursor });
          expect(current.data.length).toBeGreaterThan(0);
          backwards.unshift(...current.data);
        }
        expect(backwards).toEqual(list);

        const forwards: Item[] = [...current.data];
        while (current.nextCursor !== null) {
          current = page(list, { limit, after: current.nextCursor });
          forwards.push(...current.data);
        }
        expect(forwards).toEqual(list);
      }),
    );
  });

  it('either cursor works in either direction (cursors name gaps, not pages)', () => {
    const list = items(50);
    const middle = page(list, { limit: 10, before: page(list, { limit: 10 }).prevCursor ?? '' });
    expect(middle.data).toEqual(list.slice(30, 40));
    // After the gap before data[0] → starts at data[0]; before the gap after data[-1] → ends at data[-1].
    expect(page(list, { limit: 10, after: middle.prevCursor ?? '' }).data).toEqual(middle.data);
    expect(page(list, { limit: 10, before: middle.nextCursor ?? '' }).data).toEqual(middle.data);
  });

  it('keyset cursors survive appends: an older page continues exactly where the newest one began', () => {
    const list = items(40);
    const newest = page(list, { limit: 10 });
    const grown = [...list, ...items(45).slice(40)];
    const older = page(grown, { limit: 10, before: newest.prevCursor ?? '' });
    expect(older.data).toEqual(list.slice(20, 30));
    // The old newest page now has newer neighbours.
    expect(page(grown, { limit: 10, after: newest.prevCursor ?? '' }).nextCursor).not.toBeNull();
  });

  it(`clamps limit to MAX_PAGE_LIMIT (${String(MAX_PAGE_LIMIT)})`, () => {
    expect(page(items(500), { limit: 10_000 }).data).toHaveLength(MAX_PAGE_LIMIT);
  });

  it('rejects invalid queries', () => {
    const sequence = sequenceOf(items(5));
    const cursor = page(items(5), { limit: 2 }).prevCursor ?? '';
    for (const limit of [0, -1, 1.5, Number.NaN])
      expect(paginate(sequence, { limit })).toEqual({ ok: false, problem: 'limit' });
    expect(paginate(sequence, { limit: 2, before: cursor, after: cursor })).toEqual({
      ok: false,
      problem: 'conflicting-cursors',
    });
    for (const bad of ['', 'not a cursor!', 'e30', encodeURIComponent('{"v":1}')]) {
      expect(paginate(sequence, { limit: 2, before: bad })).toEqual({ ok: false, problem: 'cursor' });
    }
  });

  it('cursors are opaque and round-trip', () => {
    const cursor = encodeCursor({ side: 'after', key: ['2026-09-30T10:00:00.000Z', 'conv-007'] });
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(cursor).not.toContain('conv');
    expect(decodeCursor(cursor)).toEqual({ side: 'after', key: ['2026-09-30T10:00:00.000Z', 'conv-007'] });
    expect(decodeCursor(`${cursor}!`)).toBeUndefined();
  });
});

describe('refetch window (real TanStack infinite query over the MockBackend)', () => {
  type Param = Pick<PageQuery, 'before' | 'after'>;
  const conversationId = MOCK_CONVERSATION_IDS.huge;
  const live: { client: QueryClient; backend: MockBackend; unsubscribe: () => void }[] = [];

  afterEach(() => {
    for (const { client, backend, unsubscribe } of live.splice(0)) {
      unsubscribe();
      client.clear();
      backend.dispose();
    }
  });

  function setup() {
    const backend = withClient(new MockBackend({ scenario: DEFAULT_SCENARIO, seed: 1, latencyScale: 0 }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const observer = new InfiniteQueryObserver<
      CursorPage<Message>,
      Error,
      InfiniteData<CursorPage<Message>, Param>,
      readonly string[],
      Param
    >(client, {
      queryKey: ['messages', conversationId],
      queryFn: ({ pageParam, signal }) => backend.listMessages(conversationId, { limit: 30, ...pageParam }, { signal }),
      initialPageParam: {},
      getPreviousPageParam: (first) => (first.prevCursor === null ? undefined : { before: first.prevCursor }),
      getNextPageParam: (last) => (last.nextCursor === null ? undefined : { after: last.nextCursor }),
      structuralSharing: false,
      staleTime: Number.POSITIVE_INFINITY,
    });
    const unsubscribe = observer.subscribe(() => undefined);
    live.push({ client, backend, unsubscribe });
    return { backend, observer };
  }

  const positions = (data: InfiniteData<CursorPage<Message>, Param> | undefined): number[] =>
    (data?.pages ?? []).flatMap((p) => p.data.map((message) => message.position));

  it('two fetchPreviousPage calls, then a refetch: the same window, still ending at the newest message', async () => {
    const { observer } = setup();
    await expect.poll(() => observer.getCurrentResult().isSuccess).toBe(true);
    await observer.fetchPreviousPage();
    await observer.fetchPreviousPage();
    const before = positions(observer.getCurrentResult().data);
    expect(before).toEqual(Array.from({ length: 90 }, (_, i) => 9_911 + i));

    await observer.refetch();
    const after = positions(observer.getCurrentResult().data);
    expect(after).toEqual(before);
    expect(after.at(-1)).toBe(10_000);
    expect(observer.getCurrentResult().hasNextPage).toBe(false);
    expect(observer.getCurrentResult().hasPreviousPage).toBe(true);
  });

  it('after new messages were appended, the refetched window is unchanged and the rest is one fetchNextPage away', async () => {
    const { backend, observer } = setup();
    await expect.poll(() => observer.getCurrentResult().isSuccess).toBe(true);
    await observer.fetchPreviousPage();
    const before = positions(observer.getCurrentResult().data);

    const outcome = await backend.startStream(
      {
        streamId: 's1',
        kind: 'send',
        conversationId,
        request: { clientMessageId: 'c-user', assistantClientMessageId: 'c-assistant', content: 'Hello' },
      },
      { signal: new AbortController().signal, onEvent: () => undefined },
    );
    expect(outcome.kind).toBe('completed');

    await observer.refetch();
    expect(positions(observer.getCurrentResult().data)).toEqual(before);
    expect(observer.getCurrentResult().hasNextPage).toBe(true);
    await observer.fetchNextPage();
    expect(positions(observer.getCurrentResult().data).slice(-3)).toEqual([10_000, 10_001, 10_002]);
  });
});
