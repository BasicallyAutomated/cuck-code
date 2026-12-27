/**
 * Stop pressed while a coding reply is still starting (2026-12-08, the owner: in a Claude Code chat). The page names the reply (its
 * `assistantClientMessageId`, the server's run key) before the server's `message.created`; the server runs the reply
 * whether or not a page follows it, so dropping the request alone stopped nothing. The Stop now also tells the server,
 * by that id (it stops the reply the moment it opens), and the page's stream still ends `cancelled` at once.
 *
 * Negative control (main): the early Stop only aborted the request; no `…/cancel` was sent.
 */
import { describe, expect, it } from 'vitest';
import type { StreamLifecycleEvent } from '../../../src/api/contract/index.ts';
import type { StreamStartParams } from '../../../src/api/protocol.ts';
import { ctx, setup, type Call } from './http-harness.ts';

const params: StreamStartParams = {
  streamId: 'c1',
  kind: 'code',
  sessionId: 'session-1',
  request: { clientMessageId: 'u-1', assistantClientMessageId: 'reply-1', content: 'Hi' },
};

/** A coding stream whose server has said nothing yet (Claude Code starting); `…/cancel` answers 200. */
function starting() {
  let opened!: () => void;
  const open = new Promise<void>((resolve) => {
    opened = resolve;
  });
  const env = setup(({ url, init }: Call) => {
    if (url.pathname.endsWith('/cancel')) return new Response(null, { status: 204 });
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        init.signal?.addEventListener('abort', () => {
          controller.error(new DOMException('aborted', 'AbortError'));
        });
      },
    });
    opened();
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  });
  const events: StreamLifecycleEvent[] = [];
  const done = env.backend.startStream(params, { ...ctx(), onEvent: (event) => events.push(event) });
  return { ...env, open, done, events };
}

describe('Stop on a coding reply before the server named it', () => {
  it('tells the server to stop the reply by the page’s own id, and the stream ends cancelled at once', async () => {
    const { backend, calls, open, done, events } = starting();
    await open;
    await expect(backend.cancelStream('c1', ctx())).resolves.toBeNull();
    await expect(done).resolves.toMatchObject({ kind: 'error', error: { code: 'cancelled' }, partial: null });
    expect(events).toEqual([]);
    const cancel = calls.find((call) => call.url.pathname.endsWith('/cancel'));
    expect(cancel?.url.pathname).toBe('/prefix/v1/code/sessions/session-1/messages/reply-1/cancel');
    expect(cancel?.init.method).toBe('POST');
  });
});
