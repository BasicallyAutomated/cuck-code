/**
 * The REAL api.worker in a real engine, spawned by createApiClient exactly as the app does: ready
 * handshake, paged requests, a stream whose lifecycle events arrive on the main thread while its deltas
 * arrive on the MessageChannel port (where markdown.worker would listen), cancel, scenario errors, the
 * media proxy and the dev hooks — and the hardening of the worker's own scope.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { MEDIA_PROXY_TYPES, type StreamLifecycleEvent } from '../../../src/api/contract/index.ts';
import { ApiRequestError, createApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import type { ApiSchema, ApiWorkerReady } from '../../../src/api/protocol.ts';
import { MOCK_CONVERSATION_IDS, STREAM_REPLY_TEXT, generateThread } from '../../../src/mocks/chat.mock.ts';
import { createMockDataset } from '../../../src/mocks/index.ts';
import { resolvePlaceholders, resolveText } from '../../../src/mocks/placeholders.ts';
import { DEFAULT_SCENARIO, parseMockScenario } from '../../../src/mocks/scenario.ts';
import type { DeltaPortMessage } from '../../../src/workers/markdown/protocol.ts';
import { createRpcClient } from '../../../src/workers/rpc/client.ts';
import { brand } from '#brand';

const APP = { appName: brand.app.name };
const data = createMockDataset(1);
const live: { readonly handle: ApiClientHandle; readonly port: MessagePort }[] = [];

function start(mock?: string, latencyScale = 0.02) {
  const channel = new MessageChannel();
  const deltas: DeltaPortMessage[] = [];
  channel.port2.onmessage = (event: MessageEvent<DeltaPortMessage>) => {
    deltas.push(event.data);
  };
  const handle = createApiClient({
    scenario: mock === undefined ? DEFAULT_SCENARIO : parseMockScenario(mock).scenario,
    seed: 1,
    deltaPort: channel.port1,
    latencyScale,
  });
  live.push({ handle, port: channel.port2 });
  const appended = () => deltas.flatMap((message) => (message.type === 'stream.append' ? [message.delta] : []));
  return { handle, client: handle.client, deltas, appended };
}

afterEach(() => {
  for (const { handle, port } of live.splice(0)) {
    handle.dispose();
    port.close();
  }
});

const send = (suffix: string) => ({
  clientMessageId: `user-${suffix}`,
  assistantClientMessageId: `doc-${suffix}`,
  content: 'Hello from the browser test',
});

describe('api.worker (real worker, real engine)', () => {
  it('handshakes, then serves pages of the mock data in both directions', { timeout: 30_000 }, async () => {
    const { handle, client } = start();
    await expect(handle.ready).resolves.toBeUndefined();

    const newest = await client.listConversations({ limit: 20 });
    const all = data.endpoints.listConversations.populated.data;
    expect(newest.data).toEqual(resolvePlaceholders(all.slice(-20), APP));
    const older = await client.listConversations({ limit: 20, before: newest.prevCursor ?? '' });
    expect(older.data).toEqual(resolvePlaceholders(all.slice(-40, -20), APP));
    const back = await client.listConversations({ limit: 20, after: older.nextCursor ?? '' });
    expect(back.data).toEqual(newest.data);

    const thread = await client.listMessages(MOCK_CONVERSATION_IDS.huge, { limit: 50 });
    expect(thread.data).toEqual(
      resolvePlaceholders(generateThread(1, 10_000, MOCK_CONVERSATION_IDS.huge).slice(-50), APP),
    );
  });

  it('streams: lifecycle events on the main thread, deltas on the delta port', { timeout: 30_000 }, async () => {
    const { client, deltas, appended } = start();
    const events: StreamLifecycleEvent[] = [];
    const stream = client.sendMessage(MOCK_CONVERSATION_IDS.welcome, send('a'), {
      onEvent: (event) => events.push(event),
    });
    expect(stream.docId).toBe('doc-a');
    const outcome = await stream.done;
    const expected = resolveText(STREAM_REPLY_TEXT.send, APP);

    expect(outcome).toMatchObject({ kind: 'completed', message: { content: expected, clientMessageId: 'doc-a' } });
    expect(expected).toContain(brand.app.name);
    expect(events.map((event) => event.type)).toEqual(['message.accepted', 'message.created', 'message.completed']);

    // The port is a separate channel: wait for its last message, then check the whole sequence.
    await expect.poll(() => deltas.at(-1)?.type).toBe('stream.end');
    expect(deltas[0]).toEqual({ type: 'stream.open', docId: 'doc-a', initialText: '' });
    expect(deltas.at(-1)).toEqual({ type: 'stream.end', docId: 'doc-a', status: 'complete', content: expected });
    expect(appended().join('')).toBe(expected);
    const seqs = deltas.flatMap((message) => (message.type === 'stream.append' ? [message.seq] : []));
    expect(seqs).toEqual(seqs.map((_, index) => index + 1));
  });

  it('cancel stops the stream with the partial reply', { timeout: 30_000 }, async () => {
    const { client, deltas, appended } = start(undefined, 0.2);
    const stream = client.sendMessage(MOCK_CONVERSATION_IDS.welcome, send('b'), { onEvent: () => undefined });
    await expect.poll(() => appended().length, { timeout: 15_000 }).toBeGreaterThan(5);
    stream.cancel();
    const outcome = await stream.done;
    expect(outcome.kind).toBe('stopped');
    await expect.poll(() => deltas.at(-1)?.type).toBe('stream.end');
    expect(outcome).toMatchObject({ message: { status: 'stopped', content: appended().join('') } });
  });

  it('scenario errors arrive as ApiRequestError with the variant body', { timeout: 30_000 }, async () => {
    const { client } = start('listMessages:error@page2,getSettings:error');
    const first = await client.listMessages(MOCK_CONVERSATION_IDS.huge, { limit: 10 });
    const error: unknown = await client
      .listMessages(MOCK_CONVERSATION_IDS.huge, { limit: 10, before: first.prevCursor ?? '' })
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect((error as ApiRequestError).body).toEqual(data.endpoints.listMessages.error.error);
    await expect(client.getSettings()).rejects.toMatchObject({ body: data.endpoints.getSettings.error.error });
  });

  it('aborting a pending request rejects with `cancelled`', { timeout: 30_000 }, async () => {
    const { handle, client } = start('loading');
    await handle.ready;
    const controller = new AbortController();
    const pending = client.listConversations({ limit: 5 }, { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ body: { code: 'cancelled' } });
  });

  it(
    'fetchImage returns the placeholder Blob through the worker: a raster image the engine decodes',
    {
      timeout: 30_000,
    },
    async () => {
      const { client } = start();
      const image = await client.fetchImage('https://example.com/picture.png');
      const placeholder = data.endpoints.proxyMedia.populated;
      expect(image).toBeInstanceOf(Blob);
      // A type HttpBackend would accept from the real proxy (never SVG).
      expect(MEDIA_PROXY_TYPES).toContain(image.type);
      expect(image.type).toBe(placeholder.mimeType);
      expect(image.size).toBe(atob(placeholder.base64).length);
      const bitmap = await createImageBitmap(image);
      expect([bitmap.width, bitmap.height]).toEqual([160, 90]);
      bitmap.close();
    },
  );

  it(
    'registers the request-log dev hook, seeds via the handle, and cleans up on dispose',
    { timeout: 30_000 },
    async () => {
      const { handle, client } = start();
      await client.listConversations({ limit: 3 });
      const requestLog = window.__app?.requestLog;
      expect(requestLog).toBeTypeOf('function');
      // `preloadMessages` on window.__app belongs to the chat runtime (seed + load pages); the API handle only
      // exposes the seeding half.
      expect(window.__app?.preloadMessages).toBeUndefined();
      await handle.preloadMessages?.('perf-200', 200);
      await expect(client.getConversation('perf-200')).resolves.toMatchObject({ messageCount: 200 });
      const log = (await requestLog?.()) ?? [];
      expect(log.map((entry) => entry.endpoint)).toEqual(['listConversations', 'getConversation']);
      handle.dispose();
      expect(window.__app?.requestLog).toBeUndefined();
    },
  );
});

describe('api.worker hardening (real worker scope)', () => {
  /**
   * Never needed by api.worker; `fetch` is removed on top of these in mock mode. Every engine reports all
   * of them: a name the engine lacks (SharedWorker in a dedicated worker, WebSocketStream outside
   * Chromium) is just as unreachable afterwards.
   */
  const ALWAYS_SEALED = [
    'EventSource',
    'FontFace',
    'SharedWorker',
    'WebSocket',
    'WebSocketStream',
    'WebTransport',
    'Worker',
    'XMLHttpRequest',
    'caches',
    'fonts',
    'importScripts',
  ];

  /** Spawns api.worker as createApiClient does, but reads its ready payload (any mode). */
  async function readyOf(mode: 'mock' | 'http'): Promise<ApiWorkerReady> {
    const worker = new Worker(new URL('../../../src/api/worker/api.worker.ts', import.meta.url), {
      type: 'module',
      name: 'api',
    });
    const rpc = createRpcClient<ApiSchema>(worker, {
      name: 'api',
      init: { mode, scenario: DEFAULT_SCENARIO, seed: 1 },
      handshakeTimeoutMs: 15_000,
    });
    try {
      return await rpc.ready;
    } finally {
      rpc.dispose();
      worker.terminate();
    }
  }

  it('mock mode: network and script-loading globals are gone, fetch included', { timeout: 30_000 }, async () => {
    const ready = await readyOf('mock');
    expect(ready.mode).toBe('mock');
    expect([...(ready.sealedGlobals ?? [])].sort()).toEqual([...ALWAYS_SEALED, 'fetch'].sort());
  });

  it('http mode: fetch stays for HttpBackend; the rest is gone', { timeout: 30_000 }, async () => {
    const ready = await readyOf('http');
    expect(ready.mode).toBe('http');
    expect([...(ready.sealedGlobals ?? [])].sort()).toEqual([...ALWAYS_SEALED].sort());
  });

  it(
    'identifier lookups in a sealed worker scope find nothing; no nested worker starts',
    { timeout: 30_000 },
    async () => {
      interface Report {
        readonly sealed: string[];
        readonly nested: string;
        readonly seen: Record<string, string>;
      }
      for (const mode of ['mock', 'http'] as const) {
        const worker = new Worker(new URL('./sealed-scope.worker.ts', import.meta.url), { type: 'module' });
        try {
          const report = await new Promise<Report>((resolve, reject) => {
            worker.onmessage = (event: MessageEvent<Report>) => {
              resolve(event.data);
            };
            worker.onerror = (event) => {
              reject(new Error(event.message));
            };
            worker.postMessage(mode);
          });
          const expected = mode === 'mock' ? [...ALWAYS_SEALED, 'fetch'] : ALWAYS_SEALED;
          expect([...report.sealed].sort(), mode).toEqual([...expected].sort());
          for (const name of expected) expect(report.seen[name], `${mode}: ${name}`).toBe('undefined');
          if (mode === 'http') expect(report.seen['fetch']).toBe('function');
          // A nested blob: worker would get a fresh scope with fetch again.
          expect(report.nested, mode).toBe('blocked');
        } finally {
          worker.terminate();
        }
      }
    },
  );
});
