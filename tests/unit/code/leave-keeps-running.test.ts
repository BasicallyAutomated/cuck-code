/**
 * Leaving a reply is not stopping it (2026-11-25). A
 * stream's `detach` (a view going away) drops the request and sends no stop, so the server's turn runs on; only
 * `cancel` (the person's Stop) posts `…/messages/:id/cancel`. Seen through the whole client path: the ApiClient
 * facade, the worker's handlers and the HttpBackend over a scripted fetch.
 */
import { describe, expect, it } from 'vitest';
import type { StreamEvent, StreamLifecycleEvent } from '../../../src/api/contract/index.ts';
import { abortedFailure } from '../../../src/api/errors.ts';
import { createApiFacade, type ApiTransport } from '../../../src/api/facade.ts';
import { HttpBackend } from '../../../src/api/worker/http-backend.ts';
import { createApiHandlers } from '../../../src/api/worker/handlers.ts';
import { SAMPLE_SESSION_MESSAGES } from '../../../src/mocks/code.mock.ts';
import * as http from '../api/http-harness.ts';

const welcome = SAMPLE_SESSION_MESSAGES[0];
if (!welcome) throw new Error('no sample message');
const assistant = { ...welcome, id: 'm2', status: 'streaming' as const, content: '' };
const created: StreamEvent = { type: 'message.created', message: { ...assistant, parts: [] } };

/** The facade over the worker's handlers over an HttpBackend whose reply streams until the test stops it. */
function client() {
  const calls: http.Call[] = [];
  let release: () => void = () => undefined;
  let drop: (reason: unknown) => void = () => undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      // As fetch does: an aborted request errors its body.
      drop = (reason) => {
        controller.error(reason);
      };
      controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(created)}\n\n`));
      release = () => {
        controller.enqueue(
          new TextEncoder().encode(
            `data: ${JSON.stringify({ type: 'message.stopped', message: { ...assistant, status: 'stopped' } })}\n\n`,
          ),
        );
        controller.close();
      };
    },
  });
  const backend = new HttpBackend({
    baseUrl: http.BASE,
    deltaSink: () => undefined,
    fetch: (url, init) => {
      calls.push({ url, init });
      init.signal?.addEventListener('abort', () => {
        drop(new DOMException('aborted', 'AbortError'));
      });
      if (url.pathname.endsWith('/cancel')) {
        release();
        return Promise.resolve(http.json(null));
      }
      return Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    },
  });
  const handlers = createApiHandlers(() => backend) as unknown as Record<
    string,
    (params: unknown, ctx: { signal: AbortSignal; emit: (topic: string, payload: unknown) => void }) => unknown
  >;
  const listeners = new Map<string, Set<(payload: never) => void>>();
  const emit = (topic: string, payload: unknown): void => {
    for (const listener of listeners.get(topic) ?? []) (listener as (value: unknown) => void)(payload);
  };
  const transport: ApiTransport = {
    call: (method, params, signal) => {
      // As the RPC transports do: an aborted call rejects at once, and the handler's signal aborts.
      const controller = new AbortController();
      const handler = handlers[method];
      if (handler === undefined) return Promise.reject(new Error(`no ${method}`));
      return new Promise((resolve, reject) => {
        signal?.addEventListener('abort', () => {
          controller.abort();
          reject(abortedFailure());
        });
        Promise.resolve(handler(params, { signal: controller.signal, emit })).then(resolve, reject);
      }) as never;
    },
    on: (topic, listener) => {
      const set = listeners.get(topic) ?? new Set();
      listeners.set(topic, set);
      set.add(listener);
      return () => set.delete(listener);
    },
    setRealtime: () => undefined,
  };
  const facade = createApiFacade(transport);
  const events: StreamLifecycleEvent[] = [];
  const handle = facade.client.sendCodeMessage(
    's9',
    { clientMessageId: 'u1', assistantClientMessageId: 'a1', content: 'Fix the failing test' },
    { onEvent: (event) => events.push(event) },
  );
  return { handle, calls, events };
}

const cancels = (calls: readonly http.Call[]) => calls.filter((call) => call.url.pathname.endsWith('/cancel'));

describe('leaving a reply', () => {
  it('detach drops the request and sends no stop: the turn runs on', async () => {
    const { handle, calls, events } = client();
    await expect.poll(() => events.length).toBe(1);
    handle.detach();
    const outcome = await handle.done;
    expect(outcome).toMatchObject({ kind: 'error', error: { code: 'cancelled' } });
    expect(cancels(calls)).toHaveLength(0);
    // The stream's own request was aborted (the server sees a follower leave, not a Stop).
    expect(calls[0]?.init.signal?.aborted).toBe(true);
  });

  it('negative control: cancel (Stop) posts the cancel endpoint', async () => {
    const { handle, calls, events } = client();
    await expect.poll(() => events.length).toBe(1);
    handle.cancel();
    expect((await handle.done).kind).toBe('stopped');
    expect(cancels(calls).map((call) => call.url.pathname)).toEqual(['/prefix/v1/code/sessions/s9/messages/m2/cancel']);
  });
});
