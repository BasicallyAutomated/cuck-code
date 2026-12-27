/**
 * HttpBackend against a scripted fetch: URL/headers/bodies per the endpoint table, zod validation of
 * every response and stream event, ApiError mapping, abort, and the SSE stream lifecycle (deltas to the
 * sink, order enforcement, cancel, refused cancel, truncated streams).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MEDIA_PROXY_TYPES, type StreamEvent, type StreamLifecycleEvent } from '../../../src/api/contract/index.ts';
import { ApiFailure } from '../../../src/api/errors.ts';
import { STOP_END_GRACE_MS } from '../../../src/api/worker/http-backend.ts';
import type { StreamStartParams } from '../../../src/api/protocol.ts';
import { STREAM_TEMPLATE, sendMessageStream } from '../../../src/mocks/chat.mock.ts';
import { ctx, data, failure, json, setup } from './http-harness.ts';

/** An SSE response whose body the test feeds; aborting the request errors the body like a real fetch. */
function sseStream(signal: AbortSignal | null | undefined) {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  signal?.addEventListener('abort', () => {
    controller.error(new DOMException('aborted', 'AbortError'));
  });
  const encoder = new TextEncoder();
  return {
    response: new Response(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } }),
    send: (event: StreamEvent | string) => {
      controller.enqueue(encoder.encode(`data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`));
    },
    raw: (text: string) => {
      controller.enqueue(encoder.encode(text));
    },
    close: () => {
      controller.close();
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('requests', () => {
  it('GET a page: URL from the endpoint table, query params, JSON accept; the body is validated', async () => {
    const page = data.endpoints.listConversations.populated;
    const { backend, calls } = setup(() => json(page));
    await expect(backend.listConversations({ limit: 20, before: 'abc' }, ctx())).resolves.toEqual(page);
    const [call] = calls;
    expect(call?.url.href).toBe('https://api.example.test/prefix/v1/conversations?limit=20&before=abc');
    expect(call?.init.method).toBe('GET');
    expect(new Headers(call?.init.headers).get('accept')).toBe('application/json');
    expect(call?.init.body).toBeUndefined();
  });

  it('path parameters are encoded', async () => {
    const conversation = data.endpoints.getConversation.populated;
    const { backend, calls } = setup(() => json(conversation));
    await backend.getConversation('a/b?c', ctx());
    expect(calls[0]?.url.pathname).toBe('/prefix/v1/conversations/a%2Fb%3Fc');
  });

  it('a path parameter that is empty or a dot segment is refused before any request (no path traversal)', async () => {
    const { backend, calls } = setup(() => json(data.endpoints.getConversation.populated));
    const events: StreamLifecycleEvent[] = [];
    const regenerate = (conversationId: string, messageId: string) =>
      backend.startStream(
        { streamId: 'r1', kind: 'regenerate', conversationId, messageId, request: { assistantClientMessageId: 'd' } },
        { ...ctx(), onEvent: (event) => events.push(event) },
      );
    // Unguarded, these reach /v1/conversations, /v1/conversations/abc/regenerate, /v1/regenerate and
    // /v1/conversations/messages/x/regenerate: other endpoints, some of them state-changing.
    const attempts: readonly (readonly [string, () => Promise<unknown>])[] = [
      ['getConversation(..)', () => backend.getConversation('..', ctx())],
      ['getConversation(.)', () => backend.getConversation('.', ctx())],
      ['getConversation()', () => backend.getConversation('', ctx())],
      ['listMessages(..)', () => backend.listMessages('..', { limit: 5 }, ctx())],
      ['regenerate(abc, ..)', () => regenerate('abc', '..')],
      ['regenerate(.., ..)', () => regenerate('..', '..')],
      ['regenerate(., x)', () => regenerate('.', 'x')],
    ];
    for (const [name, attempt] of attempts) {
      expect(await failure(attempt()), name).toMatchObject({ code: 'validation', retryable: false });
      expect(backend.requestLog().at(-1), name).toMatchObject({ outcome: 'error', error: { code: 'validation' } });
    }
    expect(calls).toEqual([]);
    expect(events).toEqual([]);

    // Dots inside an id, or an id that merely spells an encoded dot, stay one opaque segment.
    for (const [value, segment] of [
      ['...', '...'],
      ['.a', '.a'],
      ['%2e%2e', '%252e%252e'],
    ] as const) {
      await backend.getConversation(value, ctx());
      expect(calls.at(-1)?.url.pathname, value).toBe(`/prefix/v1/conversations/${segment}`);
    }
  });

  it('PATCH sends a JSON body', async () => {
    const { backend, calls } = setup(() => json(data.endpoints.updateSettings.success));
    await backend.updateSettings({ general: { compactMessages: true } }, ctx());
    expect(calls[0]?.init.method).toBe('PATCH');
    expect(new Headers(calls[0]?.init.headers).get('content-type')).toBe('application/json');
    const body = calls[0]?.init.body;
    expect(typeof body === 'string' ? JSON.parse(body) : body).toEqual({ general: { compactMessages: true } });
  });

  it('an invalid body is `unknown`, described by paths and issue codes only', async () => {
    const leaked = 'secret-value-in-body';
    const { backend } = setup(() =>
      json({ data: [{ id: leaked, title: 1 }], prevCursor: null, nextCursor: null }, 200, { 'x-request-id': 'r-9' }),
    );
    const body = await failure(backend.listConversations({ limit: 5 }, ctx()));
    expect(body).toMatchObject({ code: 'unknown', requestId: 'r-9', retryable: false });
    expect(body.message).toContain('data.0.title');
    expect(body.message).not.toContain(leaked);
  });

  it('a non-2xx ApiError body is passed through; without one, the status decides the code', async () => {
    const apiError = data.endpoints.listMessages.error;
    expect(await failure(setup(() => json(apiError, 500)).backend.getSettings(ctx()))).toEqual(apiError.error);
    const status = async (code: number) =>
      failure(setup(() => new Response('nope', { status: code, statusText: 'X' })).backend.getSettings(ctx()));
    expect(await status(404)).toMatchObject({ code: 'not_found', retryable: false });
    expect(await status(429)).toMatchObject({ code: 'rate_limited', retryable: true });
    expect(await status(503)).toMatchObject({ code: 'unavailable', retryable: true });
    expect(await status(500)).toMatchObject({ code: 'server', retryable: true });
    expect(await status(418)).toMatchObject({ code: 'unknown', retryable: false });
  });

  it('network failure → `network` (retryable); abort → `cancelled`', async () => {
    const offline = setup(() => {
      throw new TypeError('Failed to fetch');
    });
    expect(await failure(offline.backend.getSettings(ctx()))).toMatchObject({ code: 'network', retryable: true });

    const controller = new AbortController();
    const hanging = setup(
      ({ init }) =>
        new Promise<Response>((_, reject) => {
          init.signal?.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'));
          });
        }),
    );
    const pending = hanging.backend.getSettings(ctx(controller.signal));
    controller.abort();
    expect(await failure(pending)).toMatchObject({ code: 'cancelled' });
    expect(hanging.backend.requestLog().at(-1)).toMatchObject({ endpoint: 'getSettings', outcome: 'cancelled' });
  });

  it('getSettings GETs /v1/settings', async () => {
    const settings = data.endpoints.getSettings.populated;
    const me = setup(() => json(settings));
    await expect(me.backend.getSettings(ctx())).resolves.toEqual(settings);
    expect(me.calls[0]?.url.pathname).toBe('/prefix/v1/settings');
    expect(me.calls[0]?.init.method).toBe('GET');
  });

  it('fetchImage goes through the media proxy, asks for raster images, and returns the blob', async () => {
    const { backend, calls } = setup(() => new Response('PNG', { headers: { 'content-type': 'image/png' } }));
    const blob = await backend.fetchImage('https://cdn.example.org/x.png?y=1', ctx());
    expect(await blob.text()).toBe('PNG');
    expect(blob.type).toBe('image/png');
    expect(calls[0]?.url.pathname).toBe('/prefix/v1/media/proxy');
    expect(calls[0]?.url.searchParams.get('url')).toBe('https://cdn.example.org/x.png?y=1');
    const accept = new Headers(calls[0]?.init.headers).get('accept') ?? '';
    expect(accept.split(',').map((type) => type.trim())).toEqual([
      'image/avif',
      'image/webp',
      'image/png',
      'image/jpeg',
      'image/gif',
    ]);
    expect(accept.split(',').map((type) => type.trim())).toEqual([...MEDIA_PROXY_TYPES]);
  });

  it('fetchImage types the blob with the checked essence (parameters and case dropped)', async () => {
    const { backend } = setup(() => new Response('JPEG', { headers: { 'content-type': 'Image/JPEG; q=0.9' } }));
    const blob = await backend.fetchImage('https://cdn.example.org/x.jpg', ctx());
    expect(blob.type).toBe('image/jpeg');
    expect(await blob.text()).toBe('JPEG');
  });

  it('fetchImage refuses anything but a raster image (HTML, SVG, JSON, no type)', async () => {
    const answers: Record<string, Record<string, string>> = {
      html: { 'content-type': 'text/html; charset=utf-8' },
      svg: { 'content-type': 'image/svg+xml' },
      json: { 'content-type': 'application/json' },
      untyped: {},
    };
    for (const [name, headers] of Object.entries(answers)) {
      const { backend } = setup(() => new Response('<svg onload="alert(1)"/>', { headers }));
      const body = await failure(backend.fetchImage('https://evil.example/x.png', ctx()));
      expect(body, name).toMatchObject({ code: 'unknown', retryable: false });
      expect(backend.requestLog().at(-1), name).toMatchObject({ endpoint: 'proxyMedia', outcome: 'error' });
    }
  });

  it('preloadMessages is a mock-only dev hook', async () => {
    expect((await failure(setup(() => json({})).backend.preloadMessages())).code).toBe('validation');
  });
});

// ── streams ────────────────────────────────────────────────────────────────────────────────────────

/** Event `index` of the populated send script (throws instead of returning undefined). */
function scriptEvent(index: number): StreamEvent {
  const event = sendMessageStream.populated[index];
  if (!event) throw new Error(`script has no event ${String(index)}`);
  return event;
}

function createdMessage() {
  const event = scriptEvent(1);
  if (event.type !== 'message.created') throw new Error('script event 1 is message.created');
  return event.message;
}

const params: StreamStartParams = {
  streamId: 's1',
  kind: 'send',
  conversationId: 'conv-1',
  request: { clientMessageId: 'u1', assistantClientMessageId: 'doc-1', content: 'Hi' },
};

function streamSetup(onCancel?: (feed: ReturnType<typeof sseStream>) => Response) {
  let feed: ReturnType<typeof sseStream> | undefined;
  let resolveOpened!: (value: ReturnType<typeof sseStream>) => void;
  const opened = new Promise<ReturnType<typeof sseStream>>((resolve) => {
    resolveOpened = resolve;
  });
  const env = setup(({ url, init }) => {
    if (url.pathname.endsWith('/cancel')) {
      if (!feed || !onCancel) throw new Error('unexpected cancel');
      return onCancel(feed);
    }
    feed = sseStream(init.signal);
    resolveOpened(feed);
    return feed.response;
  });
  const events: StreamLifecycleEvent[] = [];
  const done = env.backend.startStream(params, { ...ctx(), onEvent: (event) => events.push(event) });
  /** Resolves once the backend has processed `message.created` (cancel then targets the reply). */
  const created = () =>
    vi.waitFor(() => {
      expect(events.map((event) => event.type)).toContain('message.created');
    });
  return { ...env, events, done, opened, created };
}

describe('streams', () => {
  it('plays a server stream: lifecycle events to the caller, deltas to the sink, validated end to end', async () => {
    const { calls, deltas, events, done, opened } = streamSetup();
    const feed = await opened;
    expect(calls[0]?.url.pathname).toBe('/prefix/v1/conversations/conv-1/messages');
    expect(new Headers(calls[0]?.init.headers).get('accept')).toBe('text/event-stream');
    feed.raw(': keep-alive\n\n');
    for (const event of sendMessageStream.populated) feed.send(event);
    feed.close();
    const outcome = await done;

    const script = sendMessageStream.populated;
    expect(events).toEqual(script.filter((event) => event.type !== 'message.delta'));
    const completed = script.at(-1);
    if (completed?.type !== 'message.completed') throw new Error('script ends with message.completed');
    expect(outcome).toEqual({ kind: 'completed', message: completed.message });
    const appended = deltas.flatMap((message) => (message.type === 'stream.append' ? [message.delta] : []));
    expect(appended.join('')).toBe(outcome.kind === 'completed' ? outcome.message.content : '');
    expect(deltas[0]).toEqual({ type: 'stream.open', docId: 'doc-1', initialText: '' });
    expect(deltas.at(-1)).toMatchObject({ type: 'stream.end', docId: 'doc-1', status: 'complete' });
  });

  it('a failed POST rejects before any event (errorBeforeStart)', async () => {
    const env = setup(() => json(sendMessageStream.errorBeforeStart, 429));
    const events: StreamLifecycleEvent[] = [];
    expect(await failure(env.backend.startStream(params, { ...ctx(), onEvent: (e) => events.push(e) }))).toEqual(
      sendMessageStream.errorBeforeStart.error,
    );
    expect(events).toEqual([]);
    expect(env.backend.requestLog().at(-1)).toMatchObject({ endpoint: 'sendMessage', outcome: 'error' });
  });

  it('a non-SSE answer is rejected', async () => {
    const env = setup(() => json({ ok: true }));
    expect((await failure(env.backend.startStream(params, { ...ctx(), onEvent: () => undefined }))).code).toBe(
      'unknown',
    );
  });

  it('server-sent message.error ends the stream with the partial reply', async () => {
    const { deltas, done, opened } = streamSetup();
    const feed = await opened;
    for (const event of sendMessageStream.errorMidStream) feed.send(event);
    feed.close();
    const outcome = await done;
    expect(outcome).toMatchObject({
      kind: 'error',
      error: { code: 'stream_interrupted' },
      partial: { status: 'error' },
    });
    expect(deltas.at(-1)).toMatchObject({ type: 'stream.end', status: 'error' });
  });

  it('enforces order: a delta for another message, or a non-increasing seq, ends the stream', async () => {
    const created = scriptEvent(1);
    const bad: StreamEvent[] = [
      { type: 'message.delta', messageId: 'someone-else', seq: 1, delta: 'x' },
      { type: 'message.delta', messageId: STREAM_TEMPLATE.assistantMessageId, seq: 0, delta: 'x' },
    ];
    for (const violation of bad) {
      const { done, opened } = streamSetup();
      const feed = await opened;
      feed.send(created);
      feed.send({ type: 'message.delta', messageId: STREAM_TEMPLATE.assistantMessageId, seq: 1, delta: 'ok' });
      feed.send(violation);
      await expect(done).resolves.toMatchObject({
        kind: 'error',
        error: { code: 'unknown' },
        partial: { content: 'ok' },
      });
    }
  });

  it('invalid event JSON or shape ends the stream; a truncated stream is `stream_interrupted`', async () => {
    const invalid = streamSetup();
    (await invalid.opened).send('{not json');
    await expect(invalid.done).rejects.toBeInstanceOf(ApiFailure);

    const truncated = streamSetup();
    const feed = await truncated.opened;
    feed.send(scriptEvent(1));
    feed.close();
    await expect(truncated.done).resolves.toMatchObject({ kind: 'error', error: { code: 'stream_interrupted' } });
  });

  it('cancel after the reply exists: POST …/cancel, then the server ends with message.stopped', async () => {
    const stopped: StreamEvent = {
      type: 'message.stopped',
      message: { ...createdMessage(), status: 'stopped', content: 'Par' },
    };
    const { backend, calls, done, opened, created } = streamSetup((feed) => {
      feed.send(stopped);
      feed.close();
      return new Response(null, { status: 204 });
    });
    const feed = await opened;
    feed.send(scriptEvent(0));
    feed.send(scriptEvent(1));
    await created();
    await expect(backend.cancelStream('s1', ctx())).resolves.toBeNull();
    await expect(done).resolves.toMatchObject({ kind: 'stopped', message: { content: 'Par' } });
    expect(calls[1]?.url.pathname).toBe(
      `/prefix/v1/conversations/conv-1/messages/${STREAM_TEMPLATE.assistantMessageId}/cancel`,
    );
  });

  it('a Stop the server accepted but whose stream never ends: after STOP_END_GRACE_MS the stream is dropped as lost', async () => {
    // longrun Main, 2026-12-21: the cancel was answered at once and the turn ended, but the page's stream never
    // delivered message.stopped; the reply showed running until the page was reloaded. A lost stream is followed
    // again (the code chat's reconnect), and that replay ends with the stop.
    const { backend, done, opened, created } = streamSetup(() => new Response(null, { status: 204 }));
    const feed = await opened;
    feed.send(scriptEvent(0));
    feed.send(scriptEvent(1));
    await created();
    vi.useFakeTimers();
    try {
      await expect(backend.cancelStream('s1', ctx())).resolves.toBeNull();
      let settled = false;
      void done.then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(STOP_END_GRACE_MS - 1);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
    } finally {
      vi.useRealTimers();
    }
    await expect(done).resolves.toMatchObject({
      kind: 'error',
      error: { code: 'stream_interrupted', retryable: true },
      partial: { status: 'error' },
    });
  });

  it('negative control: a stream that ends with message.stopped inside the grace is never dropped', async () => {
    const stopped: StreamEvent = {
      type: 'message.stopped',
      message: { ...createdMessage(), status: 'stopped', content: 'Par' },
    };
    const { backend, done, opened, created } = streamSetup((feed) => {
      feed.send(stopped);
      feed.close();
      return new Response(null, { status: 204 });
    });
    const feed = await opened;
    feed.send(scriptEvent(0));
    feed.send(scriptEvent(1));
    await created();
    vi.useFakeTimers();
    try {
      await backend.cancelStream('s1', ctx());
      await vi.advanceTimersByTimeAsync(STOP_END_GRACE_MS * 2);
    } finally {
      vi.useRealTimers();
    }
    await expect(done).resolves.toMatchObject({ kind: 'stopped', message: { content: 'Par' } });
  });

  it('a refused cancel ends the stream with the refusal; cancel before the reply exists aborts the POST', async () => {
    const refusal = data.endpoints.cancelMessage.error;
    const refused = streamSetup(() => json(refusal, 409));
    const feed = await refused.opened;
    feed.send(scriptEvent(1));
    await refused.created();
    expect(await failure(refused.backend.cancelStream('s1', ctx()))).toEqual(refusal.error);
    await expect(refused.done).resolves.toMatchObject({ kind: 'error', error: refusal.error });

    const early = streamSetup();
    await early.opened;
    await expect(early.backend.cancelStream('s1', ctx())).resolves.toBeNull();
    await expect(early.done).resolves.toMatchObject({ kind: 'error', error: { code: 'cancelled' }, partial: null });
    expect((await failure(early.backend.cancelStream('s1', ctx()))).code).toBe('conflict');
  });
});
