/**
 * MockBackend: serves exactly the mock exports (or pages of them), applies the scenario grammar, mutates
 * in memory like a server, and plays paced, cancellable streams (lifecycle → caller, deltas → sink).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MEDIA_PROXY_TYPES,
  type Id,
  type Message,
  type StreamLifecycleEvent,
} from '../../../src/api/contract/index.ts';
import type { StreamStartParams } from '../../../src/api/protocol.ts';
import {
  MOCK_CONVERSATION_IDS,
  STREAM_REPLY_TEXT,
  generateThread,
  sendMessageStream,
} from '../../../src/mocks/chat.mock.ts';
import { plainExcerpt } from '../../../src/mocks/content.ts';
import { resolveText } from '../../../src/mocks/placeholders.ts';
import { PROFILE_AVATAR_MEDIA, PROFILE_AVATAR_URL } from '../../../src/mocks/person.mock.ts';
import { SAMPLE_SETTINGS_PATCH } from '../../../src/mocks/settings.mock.ts';
import { MOCK_TIMING } from '../../../src/mocks/timing.ts';
import type { DeltaPortMessage } from '../../../src/workers/markdown/protocol.ts';
import { APP, SEED, backend, ctx, data, disposeMockBackends, failure, resolved, walk } from './mock-harness.ts';

afterEach(() => {
  disposeMockBackends();
  vi.useRealTimers();
});

function sendParams(conversationId: Id, content = 'Hello there', streamId = 'stream-1'): StreamStartParams {
  return {
    streamId,
    kind: 'send',
    conversationId,
    request: { clientMessageId: `user-${streamId}`, assistantClientMessageId: `doc-${streamId}`, content },
  };
}

/** from…to inclusive. */
function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, index) => from + index);
}

function regenerateParams(conversationId: Id, messageId: Id, streamId: string): StreamStartParams {
  return {
    streamId,
    kind: 'regenerate',
    conversationId,
    messageId,
    request: { assistantClientMessageId: `doc-${streamId}` },
  };
}

/** A stream context whose lifecycle events nobody watches. */
const quiet = () => ({ ...ctx(), onEvent: () => undefined });

function recorder() {
  const events: StreamLifecycleEvent[] = [];
  const deltas: DeltaPortMessage[] = [];
  return {
    events,
    deltas,
    onEvent: (event: StreamLifecycleEvent) => events.push(event),
    deltaSink: (message: DeltaPortMessage) => deltas.push(message),
    text: () => deltas.flatMap((message) => (message.type === 'stream.append' ? [message.delta] : [])).join(''),
  };
}

describe('serves the mock exports (default scenario)', () => {
  it('conversation list: every page is a window of the populated variant', async () => {
    const api = backend();
    const all = await walk((query) => api.listConversations(query, ctx()));
    expect(all).toEqual(resolved(data.endpoints.listConversations.populated.data));
    const newest = await api.listConversations({ limit: 5 }, ctx());
    expect(newest.data).toEqual(all.slice(-5));
  });

  it('getConversation returns the record; unknown ids are not_found', async () => {
    const api = backend();
    for (const record of data.conversations.slice(-5)) {
      // The record as seeded, plus its usage (agent-replies.ts estimates it from the thread).
      await expect(api.getConversation(record.id, ctx())).resolves.toEqual({
        ...resolved(record),
        ...(record.kind === 'assistant' ? { usage: expect.any(Object) as unknown } : {}),
      });
    }
    expect(await failure(api.getConversation('nope', ctx()))).toEqual(data.errors.conversationNotFound.error);
  });

  it('threads: pages of generateThread (small threads walked whole, the 10k thread at both ends)', async () => {
    const api = backend();
    for (const record of data.conversations.filter((r) => r.messageCount <= 40)) {
      const all = await walk((query) => api.listMessages(record.id, query, ctx()));
      // Messenger conversations serve their authored timelines (src/mocks/messaging.mock.ts).
      const expected =
        record.kind === 'assistant'
          ? generateThread(SEED, record.messageCount, record.id)
          : data.messaging.threads[record.id];
      expect(all).toEqual(resolved(expected));
    }
    const huge = generateThread(SEED, 10_000, MOCK_CONVERSATION_IDS.huge);
    const newest = await api.listMessages(MOCK_CONVERSATION_IDS.huge, { limit: 100 }, ctx());
    expect(newest.data).toEqual(resolved(huge.slice(-100)));
    const older = await api.listMessages(
      MOCK_CONVERSATION_IDS.huge,
      { limit: 100, before: newest.prevCursor ?? '' },
      ctx(),
    );
    expect(older.data).toEqual(resolved(huge.slice(-200, -100)));
  });

  it('notifications, settings and the media placeholder (feature endpoints: tests/unit/features/<id>)', async () => {
    const api = backend();
    expect(await walk((query) => api.listNotifications(query, ctx()))).toEqual(
      resolved(data.endpoints.listNotifications.populated.data),
    );
    await expect(api.getSettings(ctx())).resolves.toEqual(data.endpoints.getSettings.populated);
    const image = await api.fetchImage('https://example.com/a.png', ctx());
    const placeholder = data.endpoints.proxyMedia.populated;
    // A type HttpBackend would accept from the real proxy, holding exactly the placeholder's bytes.
    expect(MEDIA_PROXY_TYPES).toContain(image.type);
    expect(image.type).toBe(placeholder.mimeType);
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(
      Uint8Array.from(atob(placeholder.base64), (char) => char.charCodeAt(0)),
    );
  });

  it('resolves {appName} placeholders when serving', async () => {
    const api = backend();
    const welcome = await api.getConversation(MOCK_CONVERSATION_IDS.welcome, ctx());
    expect(welcome.title).toContain(APP.appName);
    expect(welcome.title).not.toContain('{appName}');
  });

  it('rejects invalid page queries with the validation error', async () => {
    const api = backend();
    expect(await failure(api.listConversations({ limit: 0 }, ctx()))).toEqual(data.errors.invalidPageQuery.error);
    expect(await failure(api.listMessages(MOCK_CONVERSATION_IDS.huge, { limit: 5, before: 'garbage' }, ctx()))).toEqual(
      data.errors.invalidPageQuery.error,
    );
  });
});

describe('scenario grammar', () => {
  it('global empty: every endpoint answers its empty variant, and mutations still show up', async () => {
    const api = backend({ mock: 'empty' });
    await expect(api.listConversations({ limit: 10 }, ctx())).resolves.toEqual(data.endpoints.listConversations.empty);
    await expect(api.listNotifications({ limit: 10 }, ctx())).resolves.toEqual(data.endpoints.listNotifications.empty);
    await expect(api.getSettings(ctx())).resolves.toEqual(data.endpoints.getSettings.empty);
    const blank = await api.fetchImage('https://example.com/a.png', ctx());
    expect(blank.type).toBe(data.endpoints.proxyMedia.empty.mimeType);
    expect(blank.size).toBe(atob(data.endpoints.proxyMedia.empty.base64).length);
    await expect(api.getConversation('deep-link', ctx())).resolves.toEqual(
      resolved({ ...data.endpoints.getConversation.empty, id: 'deep-link' }),
    );
    await expect(api.listMessages('deep-link', { limit: 10 }, ctx())).resolves.toEqual(
      data.endpoints.listMessages.empty,
    );

    const created = await api.createConversation({ title: 'First' }, ctx());
    expect((await api.listConversations({ limit: 10 }, ctx())).data.map((c) => c.id)).toEqual([created.id]);
    await expect(api.getConversation(created.id, ctx())).resolves.toEqual({
      ...created,
      usage: expect.objectContaining({ contextTokens: 0, inputTokens: 0, outputTokens: 0 }) as unknown,
    });
  });

  it('global error: queries, mutations and streams fail with their variants', async () => {
    const api = backend({ mock: 'error' });
    expect(await failure(api.listConversations({ limit: 5 }, ctx()))).toEqual(
      data.endpoints.listConversations.error.error,
    );
    expect(await failure(api.getSettings(ctx()))).toEqual(data.endpoints.getSettings.error.error);
    expect(await failure(api.updateSettings({}, ctx()))).toEqual(data.endpoints.updateSettings.error.error);
    expect(await failure(api.createConversation({}, ctx()))).toEqual(data.endpoints.createConversation.error.error);
    const rec = recorder();
    expect(
      await failure(api.startStream(sendParams(MOCK_CONVERSATION_IDS.welcome), { ...ctx(), onEvent: rec.onEvent })),
    ).toEqual(sendMessageStream.errorBeforeStart.error);
    expect(rec.events).toEqual([]);
  });

  it('global loading: requests stay pending until aborted', async () => {
    vi.useFakeTimers();
    const api = backend({ mock: 'loading', latencyScale: 1 });
    const controller = new AbortController();
    const settled = vi.fn();
    const pending = api.listConversations({ limit: 5 }, ctx(controller.signal));
    pending.then(settled, settled);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(settled).not.toHaveBeenCalled();
    controller.abort();
    expect((await failure(pending)).code).toBe('cancelled');
    expect(api.requestLog().at(-1)).toMatchObject({ endpoint: 'listConversations', outcome: 'cancelled' });
  });

  it('an endpoint override beats the global state and leaves other endpoints alone', async () => {
    const api = backend({ mock: 'empty,listNotifications:error' });
    expect(await failure(api.listNotifications({ limit: 5 }, ctx()))).toEqual(
      data.endpoints.listNotifications.error.error,
    );
    await expect(api.listConversations({ limit: 5 }, ctx())).resolves.toEqual(data.endpoints.listConversations.empty);
  });

  it('an endpoint error variant leaves the other endpoints populated', async () => {
    const api = backend({ mock: 'getSession:error' });
    expect(await failure(api.getSession(ctx()))).toEqual(data.endpoints.getSession.error.error);
    await expect(api.getSettings(ctx())).resolves.toEqual(data.endpoints.getSettings.populated);
  });

  it('errorOnce fails the first request only (Retry recovers)', async () => {
    const api = backend({ mock: 'getSettings:errorOnce' });
    expect(await failure(api.getSettings(ctx()))).toEqual(data.endpoints.getSettings.error.error);
    await expect(api.getSettings(ctx())).resolves.toEqual(data.endpoints.getSettings.populated);
    await expect(api.getSettings(ctx())).resolves.toEqual(data.endpoints.getSettings.populated);
  });

  it('error@page3 fails the 3rd page fetched for a thread; the retry and other threads are unaffected', async () => {
    const api = backend({ mock: 'listMessages:error@page3' });
    const id = MOCK_CONVERSATION_IDS.huge;
    const first = await api.listMessages(id, { limit: 10 }, ctx());
    const second = await api.listMessages(id, { limit: 10, before: first.prevCursor ?? '' }, ctx());
    expect(await failure(api.listMessages(id, { limit: 10, before: second.prevCursor ?? '' }, ctx()))).toEqual(
      data.endpoints.listMessages.error.error,
    );
    const retry = await api.listMessages(id, { limit: 10, before: second.prevCursor ?? '' }, ctx());
    expect(retry.data.map((m) => m.position)).toEqual(Array.from({ length: 10 }, (_, i) => 9_971 + i));
    // Another conversation counts its own pages: its first two succeed, its third fails.
    const other = MOCK_CONVERSATION_IDS.formatting;
    await api.listMessages(other, { limit: 2 }, ctx());
    await api.listMessages(other, { limit: 2 }, ctx());
    expect((await failure(api.listMessages(other, { limit: 2 }, ctx()))).code).toBe('server');
  });

  it('empty@page2 answers that one request with the empty variant', async () => {
    const api = backend({ mock: 'listConversations:empty@page2' });
    const first = await api.listConversations({ limit: 5 }, ctx());
    await expect(api.listConversations({ limit: 5, before: first.prevCursor ?? '' }, ctx())).resolves.toEqual(
      data.endpoints.listConversations.empty,
    );
    expect((await api.listConversations({ limit: 5 }, ctx())).data).toEqual(first.data);
  });

  it('slow answers after the variant delay; normal requests after the base latency', async () => {
    vi.useFakeTimers();
    const api = backend({ mock: 'getSettings:slow', latencyScale: 1 });
    const settled = vi.fn();
    void api.getSettings(ctx()).then(settled);
    await vi.advanceTimersByTimeAsync(data.endpoints.getSettings.loading.delayMs - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledWith(data.endpoints.getSettings.populated);

    const quick = vi.fn();
    void api.listConversations({ limit: 1 }, ctx()).then(quick);
    await vi.advanceTimersByTimeAsync(MOCK_TIMING.requestMs);
    expect(quick).toHaveBeenCalledTimes(1);
  });
});

describe('mutations', () => {
  it('createConversation: server id, newest in the list; an untitled one is named by its first message', async () => {
    const api = backend();
    const titled = await api.createConversation({ title: 'Trip plans' }, ctx());
    expect(titled).toMatchObject({ title: 'Trip plans', messageCount: 0, preview: '' });
    const untitled = await api.createConversation({}, ctx());
    expect(untitled.title).toBe(data.endpoints.createConversation.success.title);
    const newest = await api.listConversations({ limit: 2 }, ctx());
    expect(newest.data.map((c) => c.id)).toEqual([titled.id, untitled.id]);

    await api.startStream(sendParams(untitled.id, 'Plan a picnic for Saturday'), {
      ...ctx(),
      onEvent: () => undefined,
    });
    const named = await api.getConversation(untitled.id, ctx());
    expect(named).toMatchObject({ title: 'Plan a picnic for Saturday', messageCount: 2 });
    expect(named.preview).toBe(plainExcerpt(resolveText(STREAM_REPLY_TEXT.send, APP)));
  });

  it('send appends the user message and the reply with the next positions and echoed client ids', async () => {
    const api = backend();
    const id = MOCK_CONVERSATION_IDS.formatting;
    const outcome = await api.startStream(sendParams(id, 'Explain it'), { ...ctx(), onEvent: () => undefined });
    const page = await api.listMessages(id, { limit: 3 }, ctx());
    expect(page.data.map((m) => [m.position, m.role, m.clientMessageId, m.status])).toEqual([
      [12, 'assistant', undefined, 'complete'],
      [13, 'user', 'user-stream-1', 'complete'],
      [14, 'assistant', 'doc-stream-1', 'complete'],
    ]);
    expect(page.data[1]?.content).toBe('Explain it');
    expect(outcome).toEqual({ kind: 'completed', message: page.data[2] });
    const record = await api.getConversation(id, ctx());
    expect(record).toMatchObject({ messageCount: 14, updatedAt: page.data[2]?.createdAt });
    expect(record.preview.length).toBeGreaterThan(0);
    // The conversation moved to the newest end of the list.
    expect((await api.listConversations({ limit: 1 }, ctx())).data[0]?.id).toBe(id);
  });

  it('regenerate keeps the position, sets replacesMessageId and swaps the content in place', async () => {
    const api = backend();
    const id = MOCK_CONVERSATION_IDS.formatting;
    const [target] = (await api.listMessages(id, { limit: 1 }, ctx())).data;
    if (!target) throw new Error('fixture has messages');
    const rec = recorder();
    const outcome = await api.startStream(
      {
        streamId: 'r1',
        kind: 'regenerate',
        conversationId: id,
        messageId: target.id,
        request: { assistantClientMessageId: 'doc-r1' },
      },
      { ...ctx(), onEvent: rec.onEvent },
    );
    expect(rec.events.map((e) => e.type)).toEqual(['message.created', 'message.completed']);
    expect(outcome.kind).toBe('completed');
    const [replaced] = (await api.listMessages(id, { limit: 1 }, ctx())).data;
    expect(replaced).toMatchObject({
      position: target.position,
      replacesMessageId: target.id,
      clientMessageId: 'doc-r1',
      content: resolveText(STREAM_REPLY_TEXT.regenerate, APP),
    });
    expect(replaced?.id).not.toBe(target.id);
    expect((await api.getConversation(id, ctx())).messageCount).toBe(12);
  });

  it('a regenerated reply can be regenerated again, however far up; the replaced id is gone', async () => {
    const api = backend();
    const id = MOCK_CONVERSATION_IDS.huge;
    const first = await api.startStream(regenerateParams(id, 'conv-huge-m9602', 'r1'), quiet());
    if (first.kind !== 'completed') throw new Error('first regenerate completes');
    expect(first.message).toMatchObject({ position: 9_602, replacesMessageId: 'conv-huge-m9602' });

    const second = await api.startStream(regenerateParams(id, first.message.id, 'r2'), quiet());
    expect(second).toMatchObject({
      kind: 'completed',
      message: { position: 9_602, replacesMessageId: first.message.id },
    });
    // Both earlier versions were replaced: neither id resolves any more.
    for (const gone of ['conv-huge-m9602', first.message.id]) {
      const stale = api.startStream(regenerateParams(id, gone, `r-${gone}`), quiet());
      expect(await failure(stale)).toEqual(data.errors.messageNotFound.error);
    }
  });

  it('user-typed text is stored and served verbatim: placeholders resolve in mock data only', async () => {
    const api = backend();
    const typed = 'Tell me about {appName} please';
    const titled = await api.createConversation({ title: 'My {appName} notes' }, ctx());
    expect(titled.title).toBe('My {appName} notes');
    await expect(api.getConversation(titled.id, ctx())).resolves.toMatchObject({ title: 'My {appName} notes' });

    const untitled = await api.createConversation({}, ctx());
    const rec = recorder();
    await api.startStream(sendParams(untitled.id, typed), { ...ctx(), onEvent: rec.onEvent });
    const accepted = rec.events.find((event) => event.type === 'message.accepted');
    expect(accepted).toMatchObject({ message: { content: typed } });
    const [user] = (await api.listMessages(untitled.id, { limit: 2 }, ctx())).data;
    expect(user?.content).toBe(typed);
    await expect(api.getConversation(untitled.id, ctx())).resolves.toMatchObject({ title: typed });
  });

  it('regenerating an earlier reply starts a branch there; selecting the old version brings its path back', async () => {
    const api = backend();
    const id = MOCK_CONVERSATION_IDS.huge;
    const before = await api.getConversation(id, ctx());
    const regenerated = plainExcerpt(resolveText(STREAM_REPLY_TEXT.regenerate, APP));
    const outcome = await api.startStream(regenerateParams(id, 'conv-huge-m9902', 'mid'), quiet());
    if (outcome.kind !== 'completed') throw new Error('regenerate completes');
    expect(outcome.message.versions).toEqual({ ids: ['conv-huge-m9902', outcome.message.id], index: 1 });
    await expect(api.getConversation(id, ctx())).resolves.toMatchObject({ preview: regenerated, messageCount: 9902 });

    const back = await api.selectMessageVersion(id, 'conv-huge-m9902', ctx());
    expect(back.messageCount).toBe(10_000);
    expect(back.messages.map((message) => message.position)).toEqual(range(9902, 10_000));
    expect(back.messages[0]?.versions).toEqual({ ids: ['conv-huge-m9902', outcome.message.id], index: 0 });
    await expect(api.getConversation(id, ctx())).resolves.toMatchObject({ preview: before.preview });
  });

  it('an untitled conversation keeps its title until a user message has plain text', async () => {
    const api = backend();
    const untitled = await api.createConversation({}, ctx());
    const template = data.endpoints.createConversation.success.title;
    for (const markupOnly of ['```ts\nconst x = 1;\n```', '---', '***']) {
      await api.startStream(sendParams(untitled.id, markupOnly, markupOnly), quiet());
      await expect(api.getConversation(untitled.id, ctx())).resolves.toMatchObject({ title: template });
    }
    await api.startStream(sendParams(untitled.id, 'Now a real question?', 'text'), quiet());
    await expect(api.getConversation(untitled.id, ctx())).resolves.toMatchObject({ title: 'Now a real question?' });
    // Named once: later messages do not rename it.
    await api.startStream(sendParams(untitled.id, 'Something else', 'later'), quiet());
    await expect(api.getConversation(untitled.id, ctx())).resolves.toMatchObject({ title: 'Now a real question?' });
  });

  it('a pasted message full of blank lines is accepted promptly (excerpts are linear)', async () => {
    const api = backend();
    const untitled = await api.createConversation({}, ctx());
    const rec = recorder();
    const started = performance.now();
    await api.startStream(sendParams(untitled.id, `Here is my log:${'\n'.repeat(50_000)}end`), {
      ...ctx(),
      onEvent: rec.onEvent,
    });
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(rec.events[0]?.type).toBe('message.accepted');
    await expect(api.getConversation(untitled.id, ctx())).resolves.toMatchObject({ title: 'Here is my log: end' });
  });

  it('refuses invalid streams: user message, unknown message/conversation, blank content, a second stream', async () => {
    const api = backend();
    const id = MOCK_CONVERSATION_IDS.formatting;
    const [, user] = (await api.listMessages(id, { limit: 3 }, ctx())).data;
    const regenerate = (messageId: string) =>
      api.startStream(
        {
          streamId: messageId,
          kind: 'regenerate',
          conversationId: id,
          messageId,
          request: { assistantClientMessageId: 'd' },
        },
        { ...ctx(), onEvent: () => undefined },
      );
    expect(await failure(regenerate(user?.id ?? ''))).toEqual(data.errors.notRegenerable.error);
    expect(await failure(regenerate('missing'))).toEqual(data.errors.messageNotFound.error);
    expect(await failure(api.startStream(sendParams('missing'), { ...ctx(), onEvent: () => undefined }))).toEqual(
      data.errors.conversationNotFound.error,
    );
    expect(await failure(api.startStream(sendParams(id, '  \n'), { ...ctx(), onEvent: () => undefined }))).toEqual(
      data.errors.emptyContent.error,
    );

    const slow = backend({ latencyScale: 0.01 });
    const first = slow.startStream(sendParams(id, 'one', 'a'), { ...ctx(), onEvent: () => undefined });
    expect(await failure(slow.startStream(sendParams(id, 'two', 'b'), { ...ctx(), onEvent: () => undefined }))).toEqual(
      data.errors.streamInProgress.error,
    );
    await expect(first).resolves.toMatchObject({ kind: 'completed' });
  });

  it('settings PATCH merges per section; unknown fields and wrong types are rejected', async () => {
    const api = backend({ now: () => Date.parse(data.endpoints.updateSettings.success.updatedAt) });
    await expect(api.updateSettings(SAMPLE_SETTINGS_PATCH, ctx())).resolves.toEqual(
      data.endpoints.updateSettings.success,
    );
    await expect(api.getSettings(ctx())).resolves.toEqual(data.endpoints.updateSettings.success);
    const invalid = [
      { general: { nope: true } },
      { general: { sendOnEnter: 'yes' } },
      { updatedAt: 'x' },
      { nope: {} },
    ];
    for (const patch of invalid) {
      expect(await failure(api.updateSettings(patch as never, ctx()))).toEqual(data.errors.invalidSettingsPatch.error);
    }
  });
});

describe('streams', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  const tokenMs = 1000 / MOCK_TIMING.tokensPerSecond;

  it('populated: lifecycle in order, deltas to the sink with monotonic seq, content resolved', async () => {
    const rec = recorder();
    const api = backend({ latencyScale: 1, deltaSink: rec.deltaSink });
    const params = sendParams(MOCK_CONVERSATION_IDS.welcome);
    const done = api.startStream(params, { ...ctx(), onEvent: rec.onEvent });
    await vi.runAllTimersAsync();
    const outcome = await done;

    expect(rec.events.map((e) => e.type)).toEqual(['message.accepted', 'message.created', 'message.completed']);
    const expected = resolveText(STREAM_REPLY_TEXT.send, APP);
    expect(outcome).toMatchObject({ kind: 'completed', message: { content: expected, status: 'complete' } });
    expect(rec.text()).toBe(expected);

    const docId = params.request.assistantClientMessageId;
    expect(rec.deltas[0]).toEqual({ type: 'stream.open', docId, initialText: '' });
    expect(rec.deltas.at(-1)).toEqual({ type: 'stream.end', docId, status: 'complete', content: expected });
    const seqs = rec.deltas.flatMap((m) => (m.type === 'stream.append' ? [m.seq] : []));
    expect(seqs).toEqual(seqs.map((_, i) => i + 1));
    expect(rec.deltas.every((m) => m.docId === docId)).toBe(true);
  });

  it('paces deltas: first token after the latency, then about one per token interval', async () => {
    const rec = recorder();
    const api = backend({ latencyScale: 1, deltaSink: rec.deltaSink });
    void api.startStream(sendParams(MOCK_CONVERSATION_IDS.welcome), { ...ctx(), onEvent: rec.onEvent });
    await vi.advanceTimersByTimeAsync(MOCK_TIMING.streamAcceptMs);
    expect(rec.events.map((e) => e.type)).toEqual(['message.accepted', 'message.created']);
    expect(rec.deltas.map((m) => m.type)).toEqual(['stream.open']);
    await vi.advanceTimersByTimeAsync(MOCK_TIMING.firstTokenMs);
    expect(rec.deltas).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(tokenMs * 20);
    expect(rec.deltas.length).toBeGreaterThanOrEqual(21);
    expect(rec.deltas.length).toBeLessThanOrEqual(23);
  });

  it('cancel → message.stopped with the partial content (stored, and closed on the sink)', async () => {
    const rec = recorder();
    const api = backend({ latencyScale: 1, deltaSink: rec.deltaSink });
    const params = sendParams(MOCK_CONVERSATION_IDS.welcome);
    const done = api.startStream(params, { ...ctx(), onEvent: rec.onEvent });
    await vi.advanceTimersByTimeAsync(MOCK_TIMING.streamAcceptMs + MOCK_TIMING.firstTokenMs + tokenMs * 30);
    const cancel = api.cancelStream(params.streamId, ctx());
    await vi.runAllTimersAsync();
    await expect(cancel).resolves.toBeNull();
    const outcome = await done;

    expect(outcome.kind).toBe('stopped');
    const partial = rec.text();
    expect(partial.length).toBeGreaterThan(0);
    expect(partial.length).toBeLessThan(STREAM_REPLY_TEXT.send.length);
    expect(outcome).toMatchObject({ message: { status: 'stopped', content: partial } });
    expect(rec.events.at(-1)).toMatchObject({ type: 'message.stopped', message: { content: partial } });
    expect(rec.deltas.at(-1)).toMatchObject({ type: 'stream.end', status: 'stopped', content: partial });
    const page = api.listMessages(MOCK_CONVERSATION_IDS.welcome, { limit: 1 }, ctx());
    await vi.runAllTimersAsync();
    expect((await page).data[0]).toMatchObject({ status: 'stopped', content: partial });
  });

  it('errorMidStream → message.error after some deltas; the partial reply is kept with status error', async () => {
    const rec = recorder();
    const api = backend({ mock: 'sendMessage:errorMidStream', deltaSink: rec.deltaSink });
    const outcome = await api.startStream(sendParams(MOCK_CONVERSATION_IDS.welcome), {
      ...ctx(),
      onEvent: rec.onEvent,
    });
    const appended = rec.deltas.filter((m) => m.type === 'stream.append').length;
    expect(appended).toBe(sendMessageStream.errorMidStream.filter((e) => e.type === 'message.delta').length);
    const error = sendMessageStream.errorMidStream.at(-1);
    expect(error?.type).toBe('message.error');
    expect(rec.events.map((e) => e.type)).toEqual(['message.accepted', 'message.created', 'message.error']);
    expect(outcome).toMatchObject({ kind: 'error', partial: { status: 'error', content: rec.text() } });
    expect(rec.deltas.at(-1)).toMatchObject({ type: 'stream.end', status: 'error' });
  });

  it('empty → created then completed, no deltas', async () => {
    const rec = recorder();
    const api = backend({ mock: 'sendMessage:empty', deltaSink: rec.deltaSink });
    const outcome = await api.startStream(sendParams(MOCK_CONVERSATION_IDS.welcome), {
      ...ctx(),
      onEvent: rec.onEvent,
    });
    expect(outcome).toMatchObject({ kind: 'completed', message: { content: '' } });
    expect(rec.deltas.map((m) => m.type)).toEqual(['stream.open', 'stream.end']);
  });

  it('loading → the first token waits for firstTokenDelayMs', async () => {
    const rec = recorder();
    const api = backend({ mock: 'sendMessage:loading', latencyScale: 1, deltaSink: rec.deltaSink });
    void api.startStream(sendParams(MOCK_CONVERSATION_IDS.welcome), { ...ctx(), onEvent: rec.onEvent });
    await vi.advanceTimersByTimeAsync(MOCK_TIMING.streamAcceptMs + sendMessageStream.loading.firstTokenDelayMs - 1);
    expect(rec.deltas.map((m) => m.type)).toEqual(['stream.open']);
    await vi.advanceTimersByTimeAsync(1);
    expect(rec.deltas).toHaveLength(2);
  });

  it('a refused cancel ends the stream with the refusal as an error outcome', async () => {
    const rec = recorder();
    const api = backend({ mock: 'cancelMessage:error', latencyScale: 1, deltaSink: rec.deltaSink });
    const params = sendParams(MOCK_CONVERSATION_IDS.welcome);
    const done = api.startStream(params, { ...ctx(), onEvent: rec.onEvent });
    await vi.advanceTimersByTimeAsync(MOCK_TIMING.streamAcceptMs + MOCK_TIMING.firstTokenMs);
    const cancel = api.cancelStream(params.streamId, ctx());
    cancel.catch(() => undefined);
    await vi.runAllTimersAsync();
    expect(await failure(cancel)).toEqual(data.endpoints.cancelMessage.error.error);
    await expect(done).resolves.toMatchObject({ kind: 'error', error: data.endpoints.cancelMessage.error.error });
    expect(rec.events.at(-1)).toMatchObject({ type: 'message.error' });
  });

  it('cancel for an unknown stream is a conflict; cancel before the reply exists ends with `cancelled`', async () => {
    const api = backend({ latencyScale: 1 });
    const unknown = api.cancelStream('nope', ctx());
    unknown.catch(() => undefined);
    await vi.runAllTimersAsync();
    expect(await failure(unknown)).toEqual(data.errors.streamNotActive.error);

    const quickCancel = backend({ latencyScale: 1 });
    const params = sendParams(MOCK_CONVERSATION_IDS.welcome);
    const rec = recorder();
    const done = quickCancel.startStream(params, { ...ctx(), onEvent: rec.onEvent });
    // The cancel request (120 ms) lands while the POST is still being accepted (180 ms).
    void quickCancel.cancelStream(params.streamId, ctx());
    await vi.runAllTimersAsync();
    await expect(done).resolves.toEqual({
      kind: 'error',
      error: data.errors.cancelledBeforeStart.error,
      partial: null,
    });
    expect(rec.events).toEqual([]);
  });

  it('the caller going away (abort) finishes the stream as stopped and closes the sink', async () => {
    const rec = recorder();
    const api = backend({ latencyScale: 1, deltaSink: rec.deltaSink });
    const controller = new AbortController();
    const done = api.startStream(sendParams(MOCK_CONVERSATION_IDS.welcome), {
      signal: controller.signal,
      onEvent: rec.onEvent,
    });
    await vi.advanceTimersByTimeAsync(MOCK_TIMING.streamAcceptMs + MOCK_TIMING.firstTokenMs + tokenMs * 5);
    controller.abort();
    await vi.runAllTimersAsync();
    await expect(done).resolves.toMatchObject({ kind: 'stopped' });
    expect(rec.deltas.at(-1)).toMatchObject({ type: 'stream.end', status: 'stopped' });
  });
});

describe('request log and dev hooks', () => {
  it('logs settled requests, content-free', async () => {
    const api = backend();
    await api.listConversations({ limit: 3 }, ctx());
    await api.updateSettings({ general: { compactMessages: true } }, ctx());
    await api.startStream(sendParams(MOCK_CONVERSATION_IDS.welcome, 'TOP SECRET TEXT'), {
      ...ctx(),
      onEvent: () => undefined,
    });
    await failure(api.getConversation('missing', ctx()));
    const log = api.requestLog();
    expect(log.map((entry) => [entry.endpoint, entry.outcome])).toEqual([
      ['listConversations', 'ok'],
      ['updateSettings', 'ok'],
      ['sendMessage', 'ok'],
      ['getConversation', 'error'],
    ]);
    expect(log[0]?.params).toEqual({ query: { limit: 3 } });
    expect(log[1]?.params).toEqual({ sections: ['general'] });
    expect(log[3]?.error).toEqual(data.errors.conversationNotFound.error);
    const serialized = JSON.stringify(log);
    expect(serialized).not.toContain('TOP SECRET');
    expect(serialized).not.toContain('compactMessages');
  });

  it('preloadMessages replaces a thread (or creates the conversation) with N generated messages', async () => {
    const api = backend();
    await api.preloadMessages('perf-1k', 1_000);
    await expect(api.getConversation('perf-1k', ctx())).resolves.toMatchObject({ messageCount: 1_000 });
    const all = await walk((query) => api.listMessages('perf-1k', query, ctx()), 100);
    expect(all).toEqual(resolved(generateThread(SEED, 1_000, 'perf-1k')));

    await api.preloadMessages(MOCK_CONVERSATION_IDS.huge, 50);
    const record = await api.getConversation(MOCK_CONVERSATION_IDS.huge, ctx());
    expect(record.messageCount).toBe(50);
    const page = await api.listMessages(MOCK_CONVERSATION_IDS.huge, { limit: 100 }, ctx());
    expect(page.data.map((m: Message) => m.position)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });
});

describe("the person's picture", () => {
  it("serves the avatar portrait for the sample person's avatar URL only", async () => {
    const api = backend();
    const avatar = await api.fetchImage(PROFILE_AVATAR_URL, ctx());
    expect(MEDIA_PROXY_TYPES).toContain(avatar.type);
    expect(new Uint8Array(await avatar.arrayBuffer())).toEqual(
      Uint8Array.from(atob(PROFILE_AVATAR_MEDIA.base64), (char) => char.charCodeAt(0)),
    );
    const other = await api.fetchImage('https://example.com/other.png', ctx());
    expect(other.size).toBe(atob(data.endpoints.proxyMedia.populated.base64).length);
  });
});
