/**
 * History: the infinite-query definition (real page params both ways, no structural sharing) and the
 * ConversationTimeline controller (parse before insert, one paging operation at a time, inline errors).
 */
import { InfiniteQueryObserver, QueryClient, type Query } from '@tanstack/react-query';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApiClient } from '../../../src/api/index.ts';
import type { CursorPage, Message, PageQuery } from '../../../src/api/contract/index.ts';
import { toApiErrorBody } from '../../../src/app/shell/index.ts';
import { ConversationTimeline } from '../../../src/features/chat/state/conversation-timeline.ts';
import {
  chatKeys,
  lastScreenfulLimit,
  messagesQueryOptions,
  OLDER_PAGE_LIMIT,
} from '../../../src/features/chat/state/queries.ts';
import { renderKeyOf } from '../../../src/features/chat/state/timeline-index.ts';
import { generateThread, MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { arraySequence, paginate } from '../../../src/mocks/paginate.ts';
import { brand } from '#brand';
import { createChatTestEnv, disposeChatTestEnvs, must } from './harness.tsx';

afterEach(() => {
  disposeChatTestEnvs();
});

const clients: QueryClient[] = [];
afterEach(() => {
  for (const client of clients.splice(0)) client.clear();
});

function newClient(): QueryClient {
  const client = new QueryClient();
  clients.push(client);
  return client;
}

/** A synchronous listMessages over an in-memory thread (no clone, no latency): isolates TanStack's costs. */
function fakeApi(thread: readonly Message[]): ApiClient {
  const sequence = arraySequence(thread, (message) => [message.position]);
  const listMessages = (_conversationId: string, query: PageQuery): Promise<CursorPage<Message>> => {
    const result = paginate(sequence, query);
    if (!result.ok) throw new Error(result.problem);
    return Promise.resolve(result.page);
  };
  return { listMessages } as unknown as ApiClient;
}

describe('messages query', () => {
  it('sizes the first page as the last screenful (clamped 10…100)', () => {
    const minRow = brand.layout.minRowEstimatePx;
    expect(lastScreenfulLimit(0)).toBe(10);
    expect(lastScreenfulLimit(minRow * 20)).toBe(30);
    expect(lastScreenfulLimit(minRow * 1_000)).toBe(100);
  });

  it('refetch after two fetchPreviousPage keeps the newest messages (both page params are real)', async () => {
    const env = createChatTestEnv();
    const client = newClient();
    const conversation = MOCK_CONVERSATION_IDS.huge;
    const options = messagesQueryOptions(env.apiHandle.client, conversation);
    const observer = new InfiniteQueryObserver(client, options);
    const unsubscribe = observer.subscribe(() => undefined);
    try {
      await client.infiniteQuery(options);
      await observer.fetchPreviousPage({ cancelRefetch: false });
      await observer.fetchPreviousPage({ cancelRefetch: false });
      const before = observer.getCurrentResult().data?.pages ?? [];
      expect(before).toHaveLength(3);
      const window = before.flatMap((page) => page.data.map((message) => message.position));
      expect(window.at(-1)).toBe(10_000);

      const refetched = await observer.refetch();
      const pages = refetched.data?.pages ?? [];
      const positions = pages.flatMap((page) => page.data.map((message) => message.position));
      expect(positions).toEqual(window);
      expect(positions.at(-1)).toBe(10_000);
      expect(pages.at(-1)?.nextCursor).toBeNull();
    } finally {
      unsubscribe();
    }
  });

  it('prepends without structural sharing: loaded messages keep their identity, cost independent of size', async () => {
    const pageSize = OLDER_PAGE_LIMIT;
    const thread = generateThread(1, pageSize * 260, 'perf');
    const api = fakeApi(thread);

    /** Loads `pages` pages, then times only the cache write of `samples` further prepends. */
    async function measure(pages: number, samples: number): Promise<{ readonly ms: number; readonly stable: boolean }> {
      const client = newClient();
      const options = messagesQueryOptions(api, `perf-${String(pages)}`);
      const observer = new InfiniteQueryObserver(client, options);
      const unsubscribe = observer.subscribe(() => undefined);
      try {
        await client.infiniteQuery(options);
        while ((observer.getCurrentResult().data?.pages.length ?? 0) < pages) {
          await observer.fetchPreviousPage({ cancelRefetch: false });
        }
        const query: Query | undefined = client.getQueryCache().find({ queryKey: options.queryKey });
        if (!query) throw new Error('query missing');
        const setData = query.setData.bind(query);
        const spent: number[] = [];
        query.setData = (...args: Parameters<Query['setData']>) => {
          const start = performance.now();
          const result = setData(...args);
          spent.push(performance.now() - start);
          return result;
        };
        const loaded = observer.getCurrentResult().data?.pages.flatMap((page) => page.data) ?? [];
        for (let i = 0; i < samples; i++) await observer.fetchPreviousPage({ cancelRefetch: false });
        const after = observer.getCurrentResult().data?.pages.flatMap((page) => page.data) ?? [];
        const kept = after.slice(after.length - loaded.length);
        const stable = loaded.every((message, position) => Object.is(message, kept[position]));
        // The median write, not the mean: one garbage-collection pause inside a 40-sample run of microsecond writes
        // moved the mean by several times (a loaded host failed the ratio below at random), while a write that
        // copies the loaded pages (the regression this guards) is slow every time, so the median still shows it.
        const sorted = spent.toSorted((a, b) => a - b);
        return { ms: sorted[Math.floor(sorted.length / 2)] ?? 0, stable };
      } finally {
        unsubscribe();
      }
    }

    // Warm-up (JIT), then the two sizes.
    await measure(2, 10);
    const small = await measure(2, 40);
    const large = await measure(200, 40);
    expect(small.stable).toBe(true);
    expect(large.stable).toBe(true);
    expect(large.ms).toBeLessThan(1);
    // Ratio with a 5 µs floor: both are microseconds, where timer granularity dominates a bare ratio.
    expect(Math.max(large.ms, 0.005) / Math.max(small.ms, 0.005)).toBeLessThanOrEqual(1.5);
  });
});

describe('ConversationTimeline', () => {
  async function open(env: ReturnType<typeof createChatTestEnv>, conversationId: string, viewport = 600) {
    const client = newClient();
    const options = messagesQueryOptions(env.apiHandle.client, conversationId);
    const observer = new InfiniteQueryObserver(client, options);
    const unsubscribe = observer.subscribe(() => undefined);
    const controller = new ConversationTimeline({
      conversationId,
      markdown: env.markdown,
      toErrorBody: toApiErrorBody,
      viewportHeight: () => viewport,
      minRowHeight: brand.layout.minRowEstimatePx,
    });
    controller.attach({ fetchPreviousPage: (fetchOptions) => observer.fetchPreviousPage(fetchOptions) });
    await env.markdown.ready;
    const first = await client.infiniteQuery(options);
    await controller.sync(first);
    return { client, observer, controller, unsubscribe };
  }

  it('inserts rows only after their markdown is rendered (never pending)', async () => {
    const env = createChatTestEnv();
    const { controller, unsubscribe } = await open(env, MOCK_CONVERSATION_IDS.formatting);
    try {
      expect(controller.state.ready).toBe(true);
      expect(controller.index.size).toBe(12);
      for (const key of controller.index.ids) {
        const row = controller.index.get(key);
        expect(row && env.markdown.store.get(row.renderKey)?.status).toBe('ready');
      }
      expect(controller.state.edge).toBe('end');
    } finally {
      unsubscribe();
    }
  });

  it('fetches one more page before first paint when the newest page cannot fill the viewport', async () => {
    const env = createChatTestEnv();
    const minRow = brand.layout.minRowEstimatePx;
    // The first page holds lastScreenful(window) messages; a much taller viewport is underfilled by it.
    const { controller, unsubscribe } = await open(env, MOCK_CONVERSATION_IDS.huge, minRow * 1_000);
    try {
      const firstPage = lastScreenfulLimit(window.innerHeight);
      expect(controller.index.size).toBe(firstPage + OLDER_PAGE_LIMIT);
      expect(controller.hasOlder).toBe(true);
    } finally {
      unsubscribe();
    }
  });

  it('shares one in-flight page between concurrent triggers and prepends it once, parsed', async () => {
    const env = createChatTestEnv();
    const { controller, unsubscribe } = await open(env, MOCK_CONVERSATION_IDS.huge);
    try {
      const before = controller.index.size;
      const first = controller.fetchOlder();
      expect(controller.fetchOlder()).toBe(first);
      expect(controller.state.edge).toBe('loading');
      const added: number[] = [];
      controller.onPrepend((count) => added.push(count));
      await first;
      expect(controller.index.size).toBe(before + OLDER_PAGE_LIMIT);
      expect(added).toEqual([OLDER_PAGE_LIMIT]);
      const firstKey = controller.index.ids[0] ?? '';
      expect(env.markdown.store.get(firstKey)?.status).toBe('ready');
      const log = await env.apiHandle.requestLog();
      const pages = log.filter((entry) => entry.endpoint === 'listMessages');
      expect(pages.map((entry) => entry.outcome)).toEqual(['ok', 'ok']);
    } finally {
      unsubscribe();
    }
  });

  it('tells prepend listeners who asked for a page: the user (also when joining a prefetch) or the view', async () => {
    const env = createChatTestEnv();
    const { controller, unsubscribe } = await open(env, MOCK_CONVERSATION_IDS.huge);
    try {
      const origins: string[] = [];
      controller.onPrepend((_count, origin) => origins.push(origin));
      await controller.fetchOlder();
      await controller.fetchOlder('user');
      // A user request while the view's own page is in flight makes that page the user's.
      const prefetch = controller.fetchOlder('prefetch');
      expect(controller.fetchOlder('user')).toBe(prefetch);
      await prefetch;
      await controller.fetchOlder();
      expect(origins).toEqual(['prefetch', 'user', 'user', 'prefetch']);
    } finally {
      unsubscribe();
    }
  });

  it('shows a failed page inline and waits for Retry (no automatic retry)', async () => {
    const env = createChatTestEnv({ mock: 'listMessages:error@page2' });
    const { controller, unsubscribe } = await open(env, MOCK_CONVERSATION_IDS.huge);
    try {
      const before = controller.index.ids;
      await controller.fetchOlder();
      expect(controller.state.edge).toBe('error');
      expect(controller.state.edgeError?.code).toBe('server');
      expect(controller.index.ids).toBe(before);
      // A trigger while the error shows does nothing.
      await controller.fetchOlder();
      const failed = await env.apiHandle.requestLog();
      expect(failed.filter((entry) => entry.endpoint === 'listMessages')).toHaveLength(2);
      const origins: string[] = [];
      controller.onPrepend((_count, origin) => origins.push(origin));
      await controller.retryOlder();
      expect(controller.state.edge).toBe('idle');
      expect(controller.index.size).toBe(before.length + OLDER_PAGE_LIMIT);
      // Retry is the user's request.
      expect(origins).toEqual(['user']);
    } finally {
      unsubscribe();
    }
  });

  it('reaches the beginning: the edge says so and no further request is made', async () => {
    const env = createChatTestEnv();
    const { controller, unsubscribe } = await open(env, MOCK_CONVERSATION_IDS.formatting);
    try {
      expect(controller.state.edge).toBe('end');
      await controller.fetchOlder();
      const log = await env.apiHandle.requestLog();
      expect(log.filter((entry) => entry.endpoint === 'listMessages')).toHaveLength(1);
      expect(controller.index.ids[0]).toBe(
        renderKeyOf(must(generateThread(1, 12, MOCK_CONVERSATION_IDS.formatting)[0])),
      );
    } finally {
      unsubscribe();
    }
  });

  it('uses the chat query key layout the runtime evicts by', () => {
    expect(chatKeys.messages('c1')).toEqual(['chat', 'messages', 'c1']);
  });
});
