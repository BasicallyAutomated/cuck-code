/** markdown.worker wiring: hardening, init validation, delta-port message guards. */
import { describe, expect, it, vi } from 'vitest';
import { parseDeltaMessage } from '../../../src/workers/markdown/delta.ts';
import { createMarkdownEngine } from '../../../src/workers/markdown/engine.ts';
import { PIPELINE_VERSION, type MarkdownSchema } from '../../../src/workers/markdown/protocol.ts';
import { WORKER_REQUEST_GLOBALS, sealGlobals } from '../../../src/workers/harden.ts';
import { startMarkdownWorker } from '../../../src/workers/markdown/worker-main.ts';
import { createRpcClient } from '../../../src/workers/rpc/client.ts';
import { createFakePortPair, flush } from '../../../src/workers/rpc/rpc.test-helpers.ts';
import { STRINGS } from './helpers.ts';

describe('markdown.worker hardening (src/workers/harden.ts, shared with api.worker)', () => {
  it('seals own and inherited network entry points, fetch included', () => {
    const stub = (): undefined => undefined;
    const inherited = { fetch: stub, WebSocket: stub, Worker: stub, caches: {}, FontFace: stub };
    const scope: Record<string, unknown> = Object.create(inherited) as Record<string, unknown>;
    scope['XMLHttpRequest'] = stub;
    scope['importScripts'] = stub;
    scope['EventSource'] = stub;
    scope['WebTransport'] = stub;
    scope['WebSocketStream'] = stub;
    scope['SharedWorker'] = stub;
    scope['fonts'] = {};
    scope['postMessage'] = () => undefined;
    expect(sealGlobals(scope, WORKER_REQUEST_GLOBALS)).toEqual([...WORKER_REQUEST_GLOBALS]);
    for (const name of WORKER_REQUEST_GLOBALS) expect(scope[name], name).toBeUndefined();
    expect(typeof scope['postMessage']).toBe('function');
  });

  it('covers every global a dedicated worker can issue a request through', () => {
    // A nested worker gets a fresh scope with fetch; Cache.add and font loads issue GETs.
    for (const name of [
      'fetch',
      'XMLHttpRequest',
      'WebSocket',
      'WebSocketStream',
      'WebTransport',
      'EventSource',
      'importScripts',
      'Worker',
      'SharedWorker',
      'caches',
      'FontFace',
      'fonts',
    ]) {
      expect(WORKER_REQUEST_GLOBALS, name).toContain(name);
    }
  });
});

describe('parseDeltaMessage', () => {
  it('accepts the three message kinds and rejects anything else', () => {
    expect(parseDeltaMessage({ type: 'stream.open', docId: 'd', initialText: '' })).toEqual({
      type: 'stream.open',
      docId: 'd',
      initialText: '',
    });
    expect(parseDeltaMessage({ type: 'stream.append', docId: 'd', seq: 3, delta: 'x', extra: 1 })).toEqual({
      type: 'stream.append',
      docId: 'd',
      seq: 3,
      delta: 'x',
    });
    expect(parseDeltaMessage({ type: 'stream.end', docId: 'd', status: 'stopped', content: 'c' })?.type).toBe(
      'stream.end',
    );
    for (const bad of [
      null,
      'stream.open',
      { type: 'stream.open', docId: '', initialText: '' },
      { type: 'stream.append', docId: 'd', seq: 1.5, delta: 'x' },
      { type: 'stream.append', docId: 'd', seq: 1, delta: 7 },
      { type: 'stream.end', docId: 'd', status: 'weird', content: '' },
      { type: 'stream.reset', docId: 'd' },
    ]) {
      expect(parseDeltaMessage(bad)).toBeUndefined();
    }
  });
});

describe('startMarkdownWorker', () => {
  function boot() {
    const [main, scope] = createFakePortPair();
    const accepted = vi.fn();
    const log = vi.fn();
    startMarkdownWorker(scope, {
      log,
      createEngine: (options) => {
        const engine = createMarkdownEngine(options);
        return {
          ...engine,
          acceptDelta: (message) => {
            accepted(message);
            engine.acceptDelta(message);
          },
        };
      },
    });
    return { main, accepted, log };
  }

  it('handshakes with the pipeline version, grammar list and sealed globals, then routes delta-port messages through the guard', async () => {
    const { main, accepted, log } = boot();
    const client = createRpcClient<MarkdownSchema>(main, {
      name: 'test',
      init: { strings: STRINGS, catalogHash: 'h' },
      handshakeTimeoutMs: 5_000,
      log: () => undefined,
    });
    const ready = await client.ready;
    expect(ready.pipelineVersion).toBe(PIPELINE_VERSION);
    expect(ready.grammars).toContain('typescript');
    // Sealed before the handshake: every request-capable global, reported like api.worker does.
    expect([...(ready.sealedGlobals ?? [])].sort()).toEqual([...WORKER_REQUEST_GLOBALS].sort());
    const channel = new MessageChannel();
    await client.call('attachDeltaPort', { port: channel.port2 }, { transfer: [channel.port2] });
    channel.port1.postMessage({ type: 'stream.open', docId: 'd', initialText: '' });
    channel.port1.postMessage({ type: 'bogus' });
    await vi.waitFor(() => {
      expect(accepted).toHaveBeenCalledTimes(1);
      expect(log).toHaveBeenCalledWith('dropped malformed delta message');
    });
    client.dispose();
    channel.port1.close();
  });

  it('refuses a malformed init (the worker reports an error instead of becoming ready)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      const { main } = boot();
      const client = createRpcClient<MarkdownSchema>(main, {
        name: 'test',
        init: { strings: { footnoteLabel: 1 }, catalogHash: 'h' } as unknown as MarkdownSchema['init'],
        handshakeTimeoutMs: 1_000,
        log: () => undefined,
      });
      await flush();
      // onInit threw: it is rethrown out-of-band (a worker 'error' event in a real worker).
      expect(() => vi.runOnlyPendingTimers()).toThrow(/malformed init/);
      expect(client.state).not.toBe('ready');
      client.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
