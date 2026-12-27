/**
 * MarkdownClient behaviour: the render cache (a hit sends nothing to the worker, and keeps the plain-text
 * mirror in step), block identity, streams through the store — and every way a stream must still end:
 * its final, renderMessages for a stream that never ends (taken over after a grace period) or whose final
 * comes in time (a cache hit), closeStream, and the final-before-open race. Failure paths of the
 * worker-backed client: watchdog isolation of one bad message, degraded (plain-text) mode with deltas
 * read on the main thread, delta-port loss on a respawn with and without `requestDeltaPort` (streams
 * opened after the respawn included), a respawned producer's port (`attachDeltaPort`: ready, mid-respawn,
 * plain mode), and the parse deadline with an off-screen upgrade.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkerMarkdownClient } from '../../../src/app/markdown/client.ts';
import {
  PROBE_INTERVAL_MS,
  STREAM_FINAL_GRACE_MS,
  createClientCore,
  type CoreHooks,
  type MarkdownBackend,
} from '../../../src/app/markdown/core.ts';
import {
  createInProcessMarkdownClient,
  type InProcessMarkdownClient,
  type MarkdownClient,
  type RenderedMessage,
} from '../../../src/app/markdown/index.ts';
import { createMarkdownEngine, type MarkdownEngine } from '../../../src/workers/markdown/engine.ts';
import type { DeltaPortMessage } from '../../../src/workers/markdown/protocol.ts';
import { startMarkdownWorker } from '../../../src/workers/markdown/worker-main.ts';
import { createFakeWorker, type FakeWorker } from '../../../src/workers/rpc/rpc.test-helpers.ts';
import { STRINGS } from './helpers.ts';

const clients: MarkdownClient[] = [];
const channels: MessageChannel[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const client of clients.splice(0)) client.dispose();
  for (const channel of channels.splice(0)) {
    channel.port1.close();
    channel.port2.close();
  }
});

async function inProcess(): Promise<InProcessMarkdownClient> {
  const client = createInProcessMarkdownClient({ strings: STRINGS, catalogHash: 'test' });
  clients.push(client);
  // The engine loads lazily; tests that feed deltas synchronously wait for it.
  await client.ready;
  return client;
}

const item = (key: string, content: string, conversationId = 'c1') => ({ key, content, conversationId });

function current(client: MarkdownClient, key: string): RenderedMessage {
  const message = client.store.get(key);
  if (!message) throw new Error(`no render for ${key}`);
  return message;
}

/** Feeds a whole stream (open, appends, optional end) into an in-process client. */
function feed(client: InProcessMarkdownClient, docId: string, deltas: readonly string[], end?: string): void {
  client.acceptDelta({ type: 'stream.open', docId, initialText: '' });
  deltas.forEach((delta, index) => {
    client.acceptDelta({ type: 'stream.append', docId, seq: index + 1, delta });
  });
  client.flush();
  if (end !== undefined) client.acceptDelta({ type: 'stream.end', docId, status: 'complete', content: end });
}

describe('in-process client', () => {
  it('serves repeats from the render cache without asking the worker', async () => {
    const client = await inProcess();
    await client.renderMessages([item('a', '# Title\n\nBody *text*.'), item('b', 'Other.')]);
    expect(client.stats().parseRequests).toBe(2);
    const first = current(client, 'a');
    expect(first.status).toBe('ready');
    expect(first.blocks).toHaveLength(2);
    await client.renderMessages([item('a', '# Title\n\nBody *text*.'), item('b', 'Other.')]);
    expect(client.stats().parseRequests).toBe(2);
    expect(current(client, 'a')).toBe(first);
    expect(client.stats().conversions).toEqual({ a: 1, b: 1 });
  });

  it('loads its engine lazily and queues deltas until it is ready', async () => {
    const client = createInProcessMarkdownClient({ strings: STRINGS, catalogHash: 'test' });
    clients.push(client);
    client.openStream('q', 'c1');
    client.acceptDelta({ type: 'stream.open', docId: 'q', initialText: '' });
    client.acceptDelta({ type: 'stream.append', docId: 'q', seq: 1, delta: 'Queued **text**.' });
    client.acceptDelta({ type: 'stream.end', docId: 'q', status: 'complete', content: 'Queued **text**.' });
    await client.ready;
    await vi.waitFor(() => {
      expect(current(client, 'q')).toMatchObject({ status: 'ready', streaming: false, plainText: 'Queued **text**.' });
    });
  });

  it('keeps unchanged blocks when a message is re-rendered with new content', async () => {
    const client = await inProcess();
    await client.renderMessages([item('a', 'One.\n\nTwo.\n\nThree.')]);
    const before = current(client, 'a');
    await client.renderMessages([item('a', 'One.\n\nTwo!\n\nThree.')]);
    const after = current(client, 'a');
    expect(after).not.toBe(before);
    expect(after.blocks[0]).toBe(before.blocks[0]);
    expect(after.blocks[1]).not.toBe(before.blocks[1]);
    expect(after.blocks[2]).toBe(before.blocks[2]);
  });

  it('re-requests after evictConversation', async () => {
    const client = await inProcess();
    await client.renderMessages([item('a', 'Text.'), item('b', 'Elsewhere.', 'c2')]);
    client.evictConversation('c1');
    expect(client.store.get('a')).toBeUndefined();
    expect(client.store.get('b')).toBeDefined();
    await client.renderMessages([item('a', 'Text.')]);
    expect(client.stats().parseRequests).toBe(3);
  });

  it('streams patches into the store: stable blocks keep identity, only the tail changes', async () => {
    const client = await inProcess();
    vi.useFakeTimers();
    const notified = vi.fn();
    const published = vi.fn();
    client.openStream('s', 'c1');
    client.store.subscribe('s', notified);
    client.store.subscribe('other', () => {
      throw new Error('other keys are never notified');
    });
    client.store.onStreamPublish(published);
    const send = (message: DeltaPortMessage) => {
      client.acceptDelta(message);
    };
    send({ type: 'stream.open', docId: 's', initialText: '' });
    // The first block is final once the next block's first line is complete.
    send({ type: 'stream.append', docId: 's', seq: 1, delta: 'First paragraph.\n\nSecond line\n' });
    vi.advanceTimersByTime(16);
    const one = current(client, 's');
    expect(one.streaming).toBe(true);
    expect(one.blocks.map((b) => b.stable)).toEqual([true, false]);
    send({ type: 'stream.append', docId: 's', seq: 2, delta: 'grows' });
    vi.advanceTimersByTime(16);
    const two = current(client, 's');
    expect(two.blocks[0]).toBe(one.blocks[0]);
    expect(two.blocks[1]).not.toBe(one.blocks[1]);
    expect(two.plainText).toBe('First paragraph.\n\nSecond line\ngrows');
    expect(client.textOf('s')).toBe('First paragraph.\n\nSecond line\ngrows');
    send({ type: 'stream.end', docId: 's', status: 'complete', content: 'First paragraph.\n\nSecond line\ngrows' });
    const done = current(client, 's');
    expect(done.streaming).toBe(false);
    expect(done.blocks[0]).toBe(one.blocks[0]);
    expect(done.blocks.every((b) => b.stable)).toBe(true);
    // Every row notification of a streaming doc is a stream publish (patch, patch, final).
    expect(published.mock.calls).toEqual([['s'], ['s'], ['s']]);
    expect(notified).toHaveBeenCalledTimes(3);
  });

  it('a finished stream is a cache hit for its final content', async () => {
    const client = await inProcess();
    client.openStream('s', 'c1');
    feed(client, 's', ['Done **now**.'], 'Done **now**.');
    await vi.waitFor(() => {
      expect(current(client, 's').streaming).toBe(false);
    });
    await client.renderMessages([item('s', 'Done **now**.')]);
    expect(client.stats().parseRequests).toBe(0);
  });

  it('brings the plain-text mirror in step with the final content after a resync (still a cache hit)', async () => {
    const content = 'One two three.\n\nFour five.\n';
    const client = await inProcess();
    client.openStream('g', 'c1');
    client.acceptDelta({ type: 'stream.open', docId: 'g', initialText: '' });
    client.acceptDelta({ type: 'stream.append', docId: 'g', seq: 1, delta: 'One two ' });
    // seq 2 is lost: the worker resyncs from the final content.
    client.acceptDelta({ type: 'stream.append', docId: 'g', seq: 3, delta: 'Four five.\n' });
    client.acceptDelta({ type: 'stream.end', docId: 'g', status: 'complete', content });
    await vi.waitFor(() => {
      expect(current(client, 'g').streaming).toBe(false);
    });
    const finished = current(client, 'g');
    expect(client.textOf('g')).toBe('One two Four five.\n');
    await client.renderMessages([item('g', content)]);
    expect(client.stats().parseRequests).toBe(0);
    expect(client.textOf('g')).toBe(content);
    expect(current(client, 'g').plainText).toBe(content);
    expect(current(client, 'g').blocks).toBe(finished.blocks);
  });

  it('keeps the finished render when openStream arrives after the stream already ended', async () => {
    const client = await inProcess();
    // The final overtakes message.created: nobody has opened the stream yet.
    feed(client, 'race', ['Quick **answer**.'], 'Quick **answer**.');
    await vi.waitFor(() => {
      expect(current(client, 'race').status).toBe('ready');
    });
    const finished = current(client, 'race');
    client.openStream('race', 'c9');
    expect(current(client, 'race')).toBe(finished);
    expect(finished.streaming).toBe(false);
    await client.renderMessages([item('race', 'Quick **answer**.', 'c9')]);
    expect(client.stats().parseRequests).toBe(0);
    expect(current(client, 'race')).toBe(finished);
    // It is filed under the conversation the caller named.
    client.evictConversation('c9');
    expect(client.store.get('race')).toBeUndefined();
  });

  it('renderMessages for a live stream waits for its final (a cache hit, no parse)', async () => {
    const client = await inProcess();
    client.openStream('w', 'c1');
    feed(client, 'w', ['Almost **done**.']);
    let settled = false;
    const rendering = client.renderMessages([item('w', 'Almost **done**.')]).then(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);
    client.acceptDelta({ type: 'stream.end', docId: 'w', status: 'complete', content: 'Almost **done**.' });
    await rendering;
    expect(current(client, 'w')).toMatchObject({ status: 'ready', streaming: false });
    expect(client.stats().parseRequests).toBe(0);
  });

  it('renderMessages takes over a stream that never ends; its late final is ignored', async () => {
    const client = await inProcess();
    client.openStream('stuck', 'c1');
    feed(client, 'stuck', ['Partial **answ']);
    expect(current(client, 'stuck').streaming).toBe(true);
    const started = performance.now();
    await client.renderMessages([item('stuck', 'Partial **answer**.')]);
    expect(performance.now() - started).toBeGreaterThanOrEqual(STREAM_FINAL_GRACE_MS - 50);
    const taken = current(client, 'stuck');
    expect(taken).toMatchObject({ status: 'ready', streaming: false, plainText: 'Partial **answer**.' });
    expect(client.stats().parseRequests).toBe(1);
    client.acceptDelta({ type: 'stream.end', docId: 'stuck', status: 'complete', content: 'Partial **answ' });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(current(client, 'stuck')).toBe(taken);
  }, 10_000);

  it('closeStream ends a stream with what has arrived, or with given content', async () => {
    const client = await inProcess();
    client.openStream('stop', 'c1');
    feed(client, 'stop', ['Stopped half', ' way']);
    client.closeStream('stop');
    expect(current(client, 'stop')).toMatchObject({ status: 'ready', streaming: false, plainText: 'Stopped half way' });
    expect(current(client, 'stop').blocks.every((block) => block.stable)).toBe(true);

    client.openStream('err', 'c1');
    feed(client, 'err', ['Failed *mid']);
    client.closeStream('err', 'Failed *mid*');
    await vi.waitFor(
      () => {
        expect(current(client, 'err')).toMatchObject({ status: 'ready', streaming: false, plainText: 'Failed *mid*' });
      },
      { timeout: STREAM_FINAL_GRACE_MS + 2_000 },
    );
  }, 10_000);
});

// ── worker-backed client over fake workers ───────────────────────────────────────────────────────

type EngineFactory = typeof createMarkdownEngine;

interface WorkerSetup {
  readonly client: MarkdownClient;
  readonly workers: FakeWorker[];
  readonly channel: MessageChannel;
  /** Ports handed out by `requestDeltaPort` (the producer's ends). */
  readonly fresh: MessagePort[];
}

function workerClient(
  options: {
    readonly createEngine?: EngineFactory;
    readonly silent?: boolean | ((generation: number) => boolean);
    readonly handshakeTimeoutMs?: number;
    readonly requestDeltaPort?: boolean;
  } = {},
): WorkerSetup {
  const workers: FakeWorker[] = [];
  const fresh: MessagePort[] = [];
  const channel = new MessageChannel();
  channels.push(channel);
  const client = createWorkerMarkdownClient({
    strings: STRINGS,
    catalogHash: 'test',
    deltaPort: channel.port2,
    handshakeTimeoutMs: options.handshakeTimeoutMs ?? 2_000,
    backoffInitialMs: 5,
    ...(options.requestDeltaPort === true
      ? {
          requestDeltaPort: () => {
            const next = new MessageChannel();
            channels.push(next);
            fresh.push(next.port1);
            return next.port2;
          },
        }
      : {}),
    spawn: () => {
      const generation = workers.length + 1;
      const silent = typeof options.silent === 'function' ? options.silent(generation) : options.silent === true;
      const worker = createFakeWorker((scope) => {
        if (silent) return;
        startMarkdownWorker(scope, {
          log: () => undefined,
          ...(options.createEngine ? { createEngine: options.createEngine } : {}),
        });
      });
      workers.push(worker);
      return worker;
    },
  });
  clients.push(client);
  return { client, workers, channel, fresh };
}

/** Engine whose renderMessages never finishes once it reaches content containing HANG. */
const hangingEngine: EngineFactory = (options) => {
  const real: MarkdownEngine = createMarkdownEngine(options);
  return {
    ...real,
    renderMessages: async (items, context) => {
      for (const entry of items) {
        if (entry.content.includes('HANG')) return new Promise<never>(() => undefined);
        await real.renderMessages([entry], context);
      }
      return { count: items.length };
    },
  };
};

const delayedEngine =
  (ms: number): EngineFactory =>
  (options) => {
    const real = createMarkdownEngine(options);
    return {
      ...real,
      renderMessages: async (items, context) => {
        await new Promise((resolve) => setTimeout(resolve, ms));
        return real.renderMessages(items, context);
      },
    };
  };

const post = (port: MessagePort, message: DeltaPortMessage): void => {
  port.postMessage(message);
};

/** Waits until the worker has the delta port (attachDeltaPort runs right after the handshake). */
const settle = (ms = 30): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('worker-backed client', () => {
  it('handshakes, renders, and streams deltas sent on the transferred port', async () => {
    const { client, channel } = workerClient();
    await client.ready;
    await client.renderMessages([item('a', 'Hello [link](https://example.com).')]);
    expect(current(client, 'a').status).toBe('ready');
    await settle();
    client.openStream('s', 'c1');
    post(channel.port1, { type: 'stream.open', docId: 's', initialText: '' });
    post(channel.port1, { type: 'stream.append', docId: 's', seq: 1, delta: 'Streamed text.' });
    post(channel.port1, { type: 'stream.end', docId: 's', status: 'complete', content: 'Streamed text.' });
    await vi.waitFor(() => {
      expect(current(client, 's').streaming).toBe(false);
    });
    expect(current(client, 's').plainText).toBe('Streamed text.');
    expect(current(client, 's').status).toBe('ready');
  });

  it('isolates the message that wedges the worker: only it falls back to plain text', async () => {
    const { client, workers } = workerClient({ createEngine: hangingEngine });
    await client.ready;
    await client.renderMessages([item('ok1', 'Fine *one*.'), item('bad', 'HANG here'), item('ok2', 'Fine two.')]);
    await vi.waitFor(
      () => {
        expect(current(client, 'ok2').status).toBe('ready');
        expect(current(client, 'bad').status).toBe('plain');
      },
      { timeout: 8_000 },
    );
    expect(current(client, 'ok1').status).toBe('ready');
    expect(current(client, 'bad').plainText).toBe('HANG here');
    expect(workers.length).toBeGreaterThanOrEqual(2);
    // Poisoned: asking again does not reach the worker.
    const requests = client.stats().parseRequests;
    await client.renderMessages([item('bad', 'HANG here')]);
    expect(client.stats().parseRequests).toBe(requests);
  }, 15_000);

  it('degrades to plain text for the session and reads deltas on the main thread', async () => {
    const { client, channel } = workerClient({ silent: true, handshakeTimeoutMs: 20 });
    await expect(client.ready).rejects.toMatchObject({ code: 'degraded' });
    await client.renderMessages([item('a', '# Not parsed')]);
    expect(current(client, 'a')).toMatchObject({ status: 'plain', plainText: '# Not parsed' });
    client.openStream('s', 'c1');
    post(channel.port1, { type: 'stream.open', docId: 's', initialText: '' });
    post(channel.port1, { type: 'stream.append', docId: 's', seq: 1, delta: 'plain ' });
    post(channel.port1, { type: 'stream.append', docId: 's', seq: 2, delta: 'stream' });
    await vi.waitFor(() => {
      expect(current(client, 's')).toMatchObject({ status: 'plain', plainText: 'plain stream', streaming: true });
    });
    post(channel.port1, { type: 'stream.end', docId: 's', status: 'complete', content: 'plain stream!' });
    await vi.waitFor(() => {
      expect(current(client, 's')).toMatchObject({ status: 'plain', plainText: 'plain stream!', streaming: false });
    });
  });

  it('without requestDeltaPort, a respawn keeps what live streams showed; they and later streams end via renderMessages', async () => {
    const { client, workers, channel } = workerClient();
    await client.ready;
    await settle();
    client.openStream('s', 'c1');
    post(channel.port1, { type: 'stream.open', docId: 's', initialText: '' });
    // Block 0 is promoted (stable) once the next block's first line is complete.
    post(channel.port1, { type: 'stream.append', docId: 's', seq: 1, delta: 'Shown **so far**.\n\nMore\n' });
    await vi.waitFor(() => {
      expect(current(client, 's').blocks[0]?.stable).toBe(true);
    });
    const shown = current(client, 's');
    workers[0]?.fireError();
    await vi.waitFor(() => {
      expect(workers.length).toBe(2);
    });
    await settle();
    // No reflow: the snapshot stays as it was (markdown, still streaming).
    expect(current(client, 's')).toBe(shown);
    // A stream opened now can receive nothing: it shows as awaiting its text…
    client.openStream('t', 'c1');
    expect(current(client, 't')).toMatchObject({ status: 'ready', blocks: [], plainText: '', streaming: true });
    // …and both end as soon as their completed messages arrive (no grace wait: no final can come).
    const started = performance.now();
    await client.renderMessages([item('s', 'Shown **so far**.\n\nMore\ntext.'), item('t', 'Later *answer*.')]);
    expect(performance.now() - started).toBeLessThan(STREAM_FINAL_GRACE_MS);
    expect(current(client, 's')).toMatchObject({ status: 'ready', streaming: false });
    expect(current(client, 's').blocks[0]).toBe(shown.blocks[0]);
    expect(current(client, 't')).toMatchObject({ status: 'ready', streaming: false, plainText: 'Later *answer*.' });
  });

  it('with requestDeltaPort, live streams and streams opened after a respawn keep streaming', async () => {
    const { client, workers, channel, fresh } = workerClient({ requestDeltaPort: true });
    await client.ready;
    await settle();
    client.openStream('s', 'c1');
    post(channel.port1, { type: 'stream.open', docId: 's', initialText: '' });
    post(channel.port1, { type: 'stream.append', docId: 's', seq: 1, delta: 'First paragraph.\n\nSecond line\n' });
    await vi.waitFor(() => {
      expect(current(client, 's').blocks[0]?.stable).toBe(true);
    });
    const firstBlock = current(client, 's').blocks[0];
    workers[0]?.fireError();
    await vi.waitFor(() => {
      expect(fresh).toHaveLength(1);
    });
    const port = fresh[0];
    if (!port) throw new Error('no fresh port');
    // The producer re-opens every active stream in full on the new port, then continues.
    post(port, { type: 'stream.open', docId: 's', initialText: 'First paragraph.\n\nSecond line\n' });
    post(port, { type: 'stream.append', docId: 's', seq: 2, delta: 'continues.' });
    // A stream opened after the respawn streams normally.
    client.openStream('t', 'c1');
    post(port, { type: 'stream.open', docId: 't', initialText: '' });
    post(port, { type: 'stream.append', docId: 't', seq: 1, delta: 'Fresh **stream** text' });
    await vi.waitFor(() => {
      expect(client.textOf('s')).toBe('First paragraph.\n\nSecond line\ncontinues.');
      expect(current(client, 't')).toMatchObject({
        status: 'ready',
        streaming: true,
        plainText: 'Fresh **stream** text',
      });
    });
    expect(current(client, 't').blocks.length).toBeGreaterThan(0);
    // Unchanged blocks survive the restart (no re-render of what was already shown).
    expect(current(client, 's').blocks[0]).toBe(firstBlock);
    post(port, {
      type: 'stream.end',
      docId: 's',
      status: 'complete',
      content: 'First paragraph.\n\nSecond line\ncontinues.',
    });
    post(port, { type: 'stream.end', docId: 't', status: 'complete', content: 'Fresh **stream** text' });
    await vi.waitFor(() => {
      expect(current(client, 's')).toMatchObject({ status: 'ready', streaming: false });
      expect(current(client, 't')).toMatchObject({ status: 'ready', streaming: false });
    });
    expect(current(client, 's').plainText).toBe('First paragraph.\n\nSecond line\ncontinues.');
  });

  it('with requestDeltaPort, the main thread reads deltas once the circuit opens after a handover', async () => {
    // Generation 1 starts; every replacement never answers its handshake, so the breaker opens.
    const { client, workers, fresh } = workerClient({
      requestDeltaPort: true,
      silent: (generation) => generation > 1,
      handshakeTimeoutMs: 40,
    });
    await client.ready;
    await settle();
    workers[0]?.fireError();
    await vi.waitFor(
      () => {
        expect(fresh.length).toBeGreaterThan(0);
      },
      { timeout: 4_000 },
    );
    const port = fresh[fresh.length - 1];
    if (!port) throw new Error('no fresh port');
    client.openStream('p', 'c1');
    post(port, { type: 'stream.open', docId: 'p', initialText: 'Plain ' });
    post(port, { type: 'stream.append', docId: 'p', seq: 1, delta: 'text' });
    await vi.waitFor(() => {
      expect(current(client, 'p')).toMatchObject({ status: 'plain', plainText: 'Plain text', streaming: true });
    });
  }, 10_000);

  it('attachDeltaPort (the producer respawned): the worker reads the new port from then on', async () => {
    const { client, fresh } = workerClient({ requestDeltaPort: true });
    await client.ready;
    await settle();
    const next = new MessageChannel();
    channels.push(next);
    client.attachDeltaPort?.(next.port2);
    await settle();
    client.openStream('n', 'c1');
    post(next.port1, { type: 'stream.open', docId: 'n', initialText: '' });
    post(next.port1, { type: 'stream.append', docId: 'n', seq: 1, delta: 'From the *new* producer.' });
    post(next.port1, { type: 'stream.end', docId: 'n', status: 'complete', content: 'From the *new* producer.' });
    await vi.waitFor(() => {
      expect(current(client, 'n')).toMatchObject({
        status: 'ready',
        streaming: false,
        plainText: 'From the *new* producer.',
      });
    });
    // A producer-side handover needs no port from the producer in return.
    expect(fresh).toEqual([]);
  });

  it('attachDeltaPort during a markdown.worker respawn goes to the next generation: no extra port is requested', async () => {
    const { client, workers, fresh } = workerClient({ requestDeltaPort: true });
    await client.ready;
    await settle();
    workers[0]?.fireError();
    // Both crashed: the respawned producer hands its port over before markdown.worker is back.
    const next = new MessageChannel();
    channels.push(next);
    client.attachDeltaPort?.(next.port2);
    await vi.waitFor(() => {
      expect(workers).toHaveLength(2);
    });
    await settle();
    expect(fresh).toEqual([]);
    client.openStream('n', 'c1');
    post(next.port1, { type: 'stream.open', docId: 'n', initialText: 'Back ' });
    post(next.port1, { type: 'stream.append', docId: 'n', seq: 1, delta: 'online.' });
    await vi.waitFor(() => {
      expect(current(client, 'n')).toMatchObject({ status: 'ready', streaming: true, plainText: 'Back online.' });
    });
  });

  it('in plain mode, attachDeltaPort moves main-thread reading to the new port', async () => {
    const { client, channel } = workerClient({ silent: true, handshakeTimeoutMs: 20 });
    await expect(client.ready).rejects.toMatchObject({ code: 'degraded' });
    const next = new MessageChannel();
    channels.push(next);
    client.attachDeltaPort?.(next.port2);
    client.openStream('p', 'c1');
    // The old port is no longer read: only the new producer's deltas show.
    post(channel.port1, { type: 'stream.open', docId: 'p', initialText: 'stale' });
    post(next.port1, { type: 'stream.open', docId: 'p', initialText: '' });
    post(next.port1, { type: 'stream.append', docId: 'p', seq: 1, delta: 'fresh text' });
    await vi.waitFor(() => {
      expect(current(client, 'p')).toMatchObject({ status: 'plain', plainText: 'fresh text', streaming: true });
    });
  });

  it('falls back to plain text at the deadline and upgrades only once the row is off-screen', async () => {
    const { client } = workerClient({ createEngine: delayedEngine(80) });
    await client.ready;
    await client.renderMessages([item('a', '**Bold** text.')], { deadlineMs: 10 });
    expect(current(client, 'a').status).toBe('plain');
    const unsubscribe = client.store.subscribe('a', () => undefined);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(current(client, 'a').status).toBe('plain');
    unsubscribe();
    expect(current(client, 'a').status).toBe('ready');
  });

  it('rejects an aborted wait but keeps the work for later', async () => {
    const { client } = workerClient({ createEngine: delayedEngine(40) });
    await client.ready;
    const controller = new AbortController();
    const pending = client.renderMessages([item('a', 'Later.')], { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toBeDefined();
    await vi.waitFor(() => {
      expect(client.store.get('a')?.status).toBe('ready');
    });
  });
});

describe('client core', () => {
  function stubBackend(overrides: Partial<MarkdownBackend> = {}): MarkdownBackend {
    return {
      ready: Promise.resolve(),
      render: () => Promise.resolve(),
      evict: () => undefined,
      stats: () => Promise.resolve(null),
      dispose: () => undefined,
      ...overrides,
    };
  }

  function core(backend: Partial<MarkdownBackend> = {}): { client: MarkdownClient; hooks: () => CoreHooks } {
    let hooks: CoreHooks | undefined;
    const client = createClientCore({ catalogHash: 'h', devApi: false }, (connected) => {
      hooks = connected;
      return stubBackend(backend);
    });
    clients.push(client);
    return {
      client,
      hooks: () => {
        if (!hooks) throw new Error('not connected');
        return hooks;
      },
    };
  }

  it('probes a silent worker while a stream can receive patches, never while patches flow', () => {
    vi.useFakeTimers();
    const probe = vi.fn();
    const { client, hooks } = core({ probe });
    vi.advanceTimersByTime(10_000);
    expect(probe).not.toHaveBeenCalled();
    client.openStream('s', 'c');
    vi.advanceTimersByTime(PROBE_INTERVAL_MS);
    expect(probe).toHaveBeenCalledTimes(1);
    // A patch is proof of life.
    vi.advanceTimersByTime(PROBE_INTERVAL_MS - 10);
    hooks().patch({ docId: 's', rev: 1, promoted: [], tail: null, textDelta: 'x' });
    vi.advanceTimersByTime(20);
    expect(probe).toHaveBeenCalledTimes(1);
    hooks().final({ docId: 's', status: 'complete', contentHash: 'h', blockCount: 0, changed: [] });
    vi.advanceTimersByTime(PROBE_INTERVAL_MS * 4);
    expect(probe).toHaveBeenCalledTimes(1);
    // Streams that can no longer receive anything are not probed for.
    client.openStream('t', 'c');
    hooks().orphanStreams();
    vi.advanceTimersByTime(PROBE_INTERVAL_MS * 4);
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('in plain mode without a readable delta port, streams stay plain and finish through renderMessages', async () => {
    const { client, hooks } = core();
    client.openStream('s', 'c');
    hooks().degrade(false);
    expect(current(client, 's')).toMatchObject({ status: 'plain', streaming: true });
    client.openStream('t', 'c');
    expect(current(client, 't')).toMatchObject({ status: 'plain', streaming: true, plainText: '' });
    await client.renderMessages([item('s', 'Final text.'), item('t', 'Other.')]);
    expect(current(client, 's')).toMatchObject({ status: 'plain', streaming: false, plainText: 'Final text.' });
    expect(current(client, 't').plainText).toBe('Other.');
  });

  it('ignores the patches and the final of a stream that was taken over', async () => {
    const { client, hooks } = core();
    client.openStream('s', 'c');
    hooks().patch({ docId: 's', rev: 1, promoted: [], tail: null, textDelta: 'partial' });
    client.closeStream?.('s');
    const closed = current(client, 's');
    expect(closed).toMatchObject({ streaming: false, plainText: 'partial' });
    hooks().patch({ docId: 's', rev: 2, promoted: [], tail: null, textDelta: ' late' });
    hooks().final({ docId: 's', status: 'complete', contentHash: 'h', blockCount: 0, changed: [] });
    expect(current(client, 's')).toBe(closed);
    // Opening the key again (a regenerate) starts a new stream.
    await new Promise((resolve) => setTimeout(resolve, 5));
    client.openStream('s', 'c');
    hooks().patch({ docId: 's', rev: 1, promoted: [], tail: null, textDelta: 'again' });
    expect(current(client, 's')).toMatchObject({ streaming: true, plainText: 'again' });
  });

  it('keeps a taken-over stream on screen through the deadline; other items fall back to plain', async () => {
    // A backend whose renders never finish: only the deadline settles the batch.
    const { client, hooks } = core({ render: () => new Promise<void>(() => undefined) });
    client.openStream('s', 'c');
    hooks().patch({ docId: 's', rev: 1, promoted: [], tail: null, textDelta: 'streamed so far' });
    hooks().orphanStreams();
    const shown = current(client, 's');
    await client.renderMessages([item('s', 'streamed so far, and more'), item('n', 'new message')], {
      deadlineMs: 10,
    });
    expect(current(client, 's')).toBe(shown);
    expect(current(client, 'n')).toMatchObject({ status: 'plain', plainText: 'new message' });
  });

  it('registers the markdownStats dev API', async () => {
    const client = await inProcess();
    await client.renderMessages([item('a', 'Text.')]);
    const stats = await window.__app?.markdownStats?.();
    expect(stats?.client.parseRequests).toBe(1);
    expect(stats?.worker).toMatchObject({ parses: 1, cacheHits: 0 });
    client.dispose();
    expect(window.__app?.markdownStats).toBeUndefined();
  });
});
