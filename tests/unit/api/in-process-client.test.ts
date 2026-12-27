/**
 * createInProcessApiClient: the ApiClient surface (errors as ApiRequestError, StreamHandle semantics,
 * dev hooks) over the same MockBackend and handlers api.worker runs — what jsdom tests of the chat use.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StreamLifecycleEvent } from '../../../src/api/contract/index.ts';
import {
  ApiRequestError,
  createInProcessApiClient,
  isStopOutcome,
  type ApiClientHandle,
  type InProcessApiOptions,
} from '../../../src/api/index.ts';
import { MOCK_CONVERSATION_IDS, STREAM_REPLY_TEXT, sendMessageStream } from '../../../src/mocks/chat.mock.ts';
import { createMockDataset } from '../../../src/mocks/index.ts';
import { resolveText } from '../../../src/mocks/placeholders.ts';
import { DEFAULT_SCENARIO, parseMockScenario } from '../../../src/mocks/scenario.ts';
import type { DeltaPortMessage } from '../../../src/workers/markdown/protocol.ts';
import { brand } from '#brand';

const data = createMockDataset(1);
const handles: ApiClientHandle[] = [];

function start(overrides: Partial<InProcessApiOptions> & { readonly mock?: string } = {}) {
  const deltas: DeltaPortMessage[] = [];
  const { mock, ...options } = overrides;
  const handle = createInProcessApiClient({
    scenario: mock === undefined ? DEFAULT_SCENARIO : parseMockScenario(mock).scenario,
    seed: 1,
    latencyScale: 0,
    deltaSink: (message) => deltas.push(message),
    ...options,
  });
  handles.push(handle);
  return { handle, client: handle.client, deltas };
}

afterEach(() => {
  for (const handle of handles.splice(0)) handle.dispose();
});

async function rejection(promise: Promise<unknown>): Promise<ApiRequestError> {
  const error: unknown = await promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ApiRequestError);
  return error as ApiRequestError;
}

const sendRequest = (suffix = '1') => ({
  clientMessageId: `user-${suffix}`,
  assistantClientMessageId: `doc-${suffix}`,
  content: 'Tell me more',
});

describe('requests', () => {
  it('is ready, serves pages, and maps failures to ApiRequestError with the contract body', async () => {
    const { handle, client } = start();
    await expect(handle.ready).resolves.toBeUndefined();
    const page = await client.listConversations({ limit: 3 });
    expect(page.data).toHaveLength(3);
    const error = await rejection(client.getConversation('missing'));
    expect(error.body).toEqual(data.errors.conversationNotFound.error);
    expect(error.message).toBe('not_found');
  });

  it('aborting a request rejects at once with `cancelled`', async () => {
    const { client } = start({ mock: 'loading' });
    const controller = new AbortController();
    const pending = client.listConversations({ limit: 3 }, { signal: controller.signal });
    controller.abort();
    expect((await rejection(pending)).body.code).toBe('cancelled');
    const already = await rejection(client.getSettings({ signal: AbortSignal.abort() }));
    expect(already.body.code).toBe('cancelled');
  });

  it('results cross a structured-clone boundary (no shared references with the backend)', async () => {
    const { client } = start();
    const first = await client.getSettings();
    (first.general as { sendOnEnter: boolean }).sendOnEnter = !first.general.sendOnEnter;
    await expect(client.getSettings()).resolves.toEqual(data.endpoints.getSettings.populated);
  });

  it('dev hooks: request log and preloadMessages', async () => {
    const { handle, client } = start();
    await client.listConversations({ limit: 2 });
    await handle.preloadMessages?.('perf-50', 50);
    await expect(client.getConversation('perf-50')).resolves.toMatchObject({ messageCount: 50 });
    const log = await handle.requestLog();
    expect(log.map((entry) => entry.endpoint)).toEqual(['listConversations', 'getConversation']);
  });
});

describe('streams', () => {
  it('docId, lifecycle events in order, deltas to the sink, and `done` with the outcome', async () => {
    const { client, deltas } = start();
    const events: StreamLifecycleEvent[] = [];
    const handle = client.sendMessage(MOCK_CONVERSATION_IDS.welcome, sendRequest(), {
      onEvent: (event) => events.push(event),
    });
    expect(handle.docId).toBe('doc-1');
    const outcome = await handle.done;
    const text = resolveText(STREAM_REPLY_TEXT.send, { appName: brand.app.name });
    expect(outcome).toMatchObject({ kind: 'completed', message: { content: text, clientMessageId: 'doc-1' } });
    expect(isStopOutcome(outcome)).toBe(false);
    expect(events.map((event) => event.type)).toEqual(['message.accepted', 'message.created', 'message.completed']);
    expect(events[0]).toMatchObject({ message: { clientMessageId: 'user-1', content: 'Tell me more' } });
    const appended = deltas.flatMap((message) => (message.type === 'stream.append' ? [message.delta] : []));
    expect(appended.join('')).toBe(text);
    expect(deltas.every((message) => message.docId === 'doc-1')).toBe(true);
  });

  it('cancel() → stopped with the partial content', async () => {
    const { client, deltas } = start({ latencyScale: 0.05 });
    const handle = client.sendMessage(MOCK_CONVERSATION_IDS.welcome, sendRequest(), { onEvent: () => undefined });
    await vi.waitFor(() => {
      expect(deltas.filter((message) => message.type === 'stream.append').length).toBeGreaterThan(5);
    });
    handle.cancel();
    const outcome = await handle.done;
    expect(outcome.kind).toBe('stopped');
    const partial = deltas.flatMap((message) => (message.type === 'stream.append' ? [message.delta] : [])).join('');
    expect(outcome).toMatchObject({ message: { status: 'stopped', content: partial } });
    expect(isStopOutcome(outcome)).toBe(true);
    handle.cancel(); // after settling: a no-op
  });

  it('cancel() before the reply exists: an error outcome coded `cancelled`, which is a stop', async () => {
    const { client, deltas } = start({ latencyScale: 1 });
    const events: StreamLifecycleEvent[] = [];
    const handle = client.sendMessage(MOCK_CONVERSATION_IDS.welcome, sendRequest(), { onEvent: (e) => events.push(e) });
    handle.cancel();
    const outcome = await handle.done;
    expect(outcome).toMatchObject({ kind: 'error', error: { code: 'cancelled' }, partial: null });
    expect(isStopOutcome(outcome)).toBe(true);
    expect(events).toEqual([]);
    expect(deltas).toEqual([]);
    // Nothing reached the thread: the user message was never accepted.
    const [last] = (await client.listMessages(MOCK_CONVERSATION_IDS.welcome, { limit: 1 })).data;
    expect(last?.clientMessageId).toBeUndefined();
  });

  it('errorBeforeStart: `done` resolves (never rejects) with an error outcome and no events', async () => {
    const { client } = start({ mock: 'sendMessage:errorBeforeStart' });
    const events: StreamLifecycleEvent[] = [];
    const handle = client.sendMessage(MOCK_CONVERSATION_IDS.welcome, sendRequest(), { onEvent: (e) => events.push(e) });
    const outcome = await handle.done;
    expect(outcome).toEqual({ kind: 'error', error: sendMessageStream.errorBeforeStart.error, partial: null });
    expect(isStopOutcome(outcome)).toBe(false);
    expect(events).toEqual([]);
  });

  it('regenerate streams into the replaced slot', async () => {
    const { client } = start();
    const [last] = (await client.listMessages(MOCK_CONVERSATION_IDS.welcome, { limit: 1 })).data;
    if (!last) throw new Error('fixture has messages');
    const handle = client.regenerateMessage(
      MOCK_CONVERSATION_IDS.welcome,
      last.id,
      { assistantClientMessageId: 'r1' },
      {
        onEvent: () => undefined,
      },
    );
    expect(handle.docId).toBe('r1');
    await expect(handle.done).resolves.toMatchObject({
      kind: 'completed',
      message: { position: last.position, replacesMessageId: last.id },
    });
  });

  it('dispose: in-flight streams settle, later calls fail with `cancelled`', async () => {
    const { handle, client } = start({ latencyScale: 1 });
    const stream = client.sendMessage(MOCK_CONVERSATION_IDS.welcome, sendRequest(), { onEvent: () => undefined });
    handle.dispose();
    const outcome = await stream.done;
    expect(['error', 'stopped']).toContain(outcome.kind);
    expect((await rejection(client.getSettings())).body.code).toBe('cancelled');
  });
});
