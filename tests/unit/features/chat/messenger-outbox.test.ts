/**
 * The messenger outbox (src/features/chat/messenger/outbox.ts): optimistic rows that become the server's message in
 * the same slot, order, holding while offline and going on `resume()`, retries with backoff for retryable failures,
 * `failed` with Retry for the rest, idempotent client ids, and voice recordings uploaded first.
 */
import { describe, expect, it, vi } from 'vitest';
import type { ApiErrorBody, Message, PostMessageRequest } from '../../../../src/api/contract/index.ts';
import { ApiRequestError, type UploadHandle } from '../../../../src/api/index.ts';
import { MAX_ATTEMPTS, Outbox, type OutboxTarget } from '../../../../src/features/chat/messenger/outbox.ts';

const NETWORK: ApiErrorBody = { code: 'network', message: '', retryable: true, requestId: '' };
const FORBIDDEN: ApiErrorBody = { code: 'forbidden', message: '', retryable: false, requestId: '' };

interface Harness {
  readonly outbox: Outbox;
  readonly rows: Map<string, Message>;
  readonly order: string[];
  readonly posts: PostMessageRequest[];
  readonly unsent: Set<string>;
  readonly target: OutboxTarget;
  online: boolean;
  /** Each post's result in turn: a body fails it, undefined succeeds. */
  readonly failures: (ApiErrorBody | undefined)[];
  readonly scheduled: (() => void)[];
  readonly upload: ReturnType<typeof vi.fn>;
}

function harness(): Harness {
  let ids = 0;
  const h: Harness = {
    rows: new Map(),
    order: [],
    posts: [],
    unsent: new Set(),
    online: true,
    failures: [],
    scheduled: [],
    upload: vi.fn((): UploadHandle => ({
      uploadId: 'u1',
      done: Promise.resolve({
        kind: 'completed',
        attachment: {
          id: 'att-1',
          name: 'Voice message',
          mimeType: 'audio/webm',
          sizeBytes: 3,
          url: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      }),
      cancel: () => undefined,
    })),
    target: undefined as unknown as OutboxTarget,
    outbox: undefined as unknown as Outbox,
  };
  const target: OutboxTarget = {
    insert: (message) => {
      h.rows.set(message.clientMessageId ?? message.id, message);
      h.order.push(message.clientMessageId ?? message.id);
      return Promise.resolve();
    },
    update: (message) => {
      h.rows.set(message.clientMessageId ?? message.id, message);
    },
    setUnsent: (key, unsent) => {
      if (unsent) h.unsent.add(key);
      else h.unsent.delete(key);
    },
  };
  const outbox = new Outbox({
    api: {
      postMessage: (conversationId, body) => {
        h.posts.push(body);
        const failure = h.failures.shift();
        if (failure) return Promise.reject(new ApiRequestError(failure));
        return Promise.resolve({
          id: `server-${body.clientMessageId}`,
          clientMessageId: body.clientMessageId,
          conversationId,
          role: 'user',
          content: body.content,
          status: 'complete',
          position: 40 + h.posts.length,
          createdAt: '2026-01-01T00:00:01.000Z',
          ...(body.attachmentIds
            ? {
                parts: body.attachmentIds.map((id) => ({
                  type: 'attachment' as const,
                  attachment: {
                    id,
                    name: 'Voice message',
                    mimeType: 'audio/webm',
                    sizeBytes: 3,
                    url: null,
                    createdAt: '2026-01-01T00:00:00.000Z',
                  },
                })),
              }
            : {}),
        });
      },
      upload: h.upload as never,
    },
    me: () => 'me',
    online: () => h.online,
    now: () => Date.UTC(2026, 0, 1),
    newId: () => `client-${String((ids += 1))}`,
    schedule: (callback) => {
      h.scheduled.push(callback);
    },
  });
  Object.assign(h, { outbox, target });
  return h;
}

const settle = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

describe('outbox', () => {
  it('shows a post at once (sending), then puts the server’s message in the same slot', async () => {
    const h = harness();
    const key = h.outbox.post('c', { content: 'Hello' }, h.target, 9);
    expect(key).toBe('client-1');
    expect(h.rows.get('client-1')).toMatchObject({ id: 'client-1', position: 9, author: { kind: 'user', id: 'me' } });
    expect(h.outbox.states('c').get('client-1')).toBe('sending');
    await settle();
    expect(h.posts).toEqual([{ clientMessageId: 'client-1', content: 'Hello' }]);
    expect(h.rows.get('client-1')).toMatchObject({ id: 'server-client-1', position: 41 });
    expect(h.outbox.states('c').size).toBe(0);
  });

  it('refuses a blank post without files', () => {
    const h = harness();
    expect(h.outbox.post('c', { content: '  ' }, h.target, 1)).toBeNull();
    expect(h.rows.size).toBe(0);
  });

  it('sends in the order written, one at a time', async () => {
    const h = harness();
    h.outbox.post('c', { content: 'one' }, h.target, 1);
    h.outbox.post('c', { content: 'two' }, h.target, 2);
    h.outbox.post('c', { content: 'three', replyToId: 'm1' }, h.target, 3);
    await settle();
    await settle();
    expect(h.posts.map((body) => body.content)).toEqual(['one', 'two', 'three']);
    expect(h.posts[2]?.replyToId).toBe('m1');
  });

  it('holds posts while offline (still sending) and sends them on resume', async () => {
    const h = harness();
    h.online = false;
    h.outbox.post('c', { content: 'later' }, h.target, 1);
    await settle();
    expect(h.posts).toHaveLength(0);
    expect(h.outbox.states('c').get('client-1')).toBe('sending');
    h.online = true;
    h.outbox.resume();
    await settle();
    expect(h.posts).toHaveLength(1);
    expect(h.outbox.states('c').size).toBe(0);
  });

  it('retries a retryable failure with the same client id, then fails after MAX_ATTEMPTS', async () => {
    const h = harness();
    h.failures.push(NETWORK, NETWORK, NETWORK, NETWORK);
    h.outbox.post('c', { content: 'flaky' }, h.target, 1);
    for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt += 1) {
      await settle();
      expect(h.outbox.states('c').get('client-1')).toBe('sending');
      h.scheduled.shift()?.();
    }
    await settle();
    expect(h.posts.map((body) => body.clientMessageId)).toEqual(Array.from({ length: MAX_ATTEMPTS }, () => 'client-1'));
    expect(h.outbox.states('c').get('client-1')).toBe('failed');
    expect(h.unsent.has('client-1')).toBe(true);
    expect(h.outbox.errorOf('client-1')?.code).toBe('network');
    // Retry: counted again, and it goes.
    expect(h.outbox.retry('client-1')).toBe(true);
    expect(h.unsent.has('client-1')).toBe(false);
    await settle();
    expect(h.outbox.states('c').size).toBe(0);
    expect(h.rows.get('client-1')?.id).toBe('server-client-1');
  });

  it('a failure that will not change fails at once, and later posts still go', async () => {
    const h = harness();
    h.failures.push(FORBIDDEN);
    h.outbox.post('c', { content: 'refused' }, h.target, 1);
    h.outbox.post('c', { content: 'fine' }, h.target, 2);
    await settle();
    await settle();
    expect(h.outbox.states('c').get('client-1')).toBe('failed');
    expect(h.rows.get('client-2')?.id).toBe('server-client-2');
    expect(h.outbox.retry('client-2')).toBe(false);
  });

  it('a voice message uploads its recording first, once, and keeps its measured length', async () => {
    const h = harness();
    h.failures.push(NETWORK);
    const recording = { blob: new Blob(['abc'], { type: 'audio/webm' }), mimeType: 'audio/webm', durationMs: 4200 };
    h.outbox.post('c', { content: '', recording }, h.target, 1);
    const optimistic = h.rows.get('client-1');
    expect(optimistic?.parts?.[0]).toMatchObject({
      type: 'attachment',
      attachment: { id: 'local-client-1', durationMs: 4200 },
    });
    await settle();
    h.scheduled.shift()?.();
    await settle();
    expect(h.upload).toHaveBeenCalledTimes(1);
    expect(h.posts.at(-1)?.attachmentIds).toEqual(['att-1']);
    const stored = h.rows.get('client-1');
    expect(stored?.parts?.[0]).toMatchObject({ attachment: { id: 'att-1', durationMs: 4200 } });
  });
});
