import { afterEach, describe, expect, it, vi } from 'vitest';
import { RpcError, createRpcClient } from './client.ts';
import { RPC_VERSION, type RpcSchema } from './protocol.ts';
import { createRpcServer, type RpcHandlers, type RpcServerOptions } from './server.ts';
import { createFakePortPair, flush, type FakePort } from './rpc.test-helpers.ts';

interface TestSchema extends RpcSchema {
  readonly init: { readonly label: string };
  readonly ready: { readonly label: string; readonly ports: number };
  readonly methods: {
    readonly echo: { readonly params: { readonly text: string }; readonly result: { readonly text: string } };
    readonly fail: { readonly params: { readonly mode: 'plain' | 'rpc' | 'string' }; readonly result: never };
    readonly wait: { readonly params: { readonly ms: number }; readonly result: 'done' };
    readonly stubborn: { readonly params: null; readonly result: 'ignored-abort' };
    readonly chatty: { readonly params: { readonly steps: number }; readonly result: number };
    readonly buffer: { readonly params: { readonly size: number }; readonly result: ArrayBuffer };
    readonly unclonable: { readonly params: null; readonly result: unknown };
  };
  readonly events: {
    readonly note: { readonly text: string };
  };
}

function abortable(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(signal.reason as Error);
      },
      { once: true },
    );
  });
}

const handlers: RpcHandlers<TestSchema> = {
  echo: (params, ctx) => {
    ctx.emit('note', { text: `echo:${params.text}` });
    return { text: params.text };
  },
  fail: (params) => {
    if (params.mode === 'rpc') throw new RpcError('api-error', 'upstream said no', { status: 503 });
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- the server must cope with non-Error throws.
    if (params.mode === 'string') throw 'not an Error';
    throw new TypeError('boom');
  },
  wait: async (params, ctx) => {
    await abortable(params.ms, ctx.signal);
    return 'done' as const;
  },
  stubborn: async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    return 'ignored-abort' as const;
  },
  chatty: async (params, ctx) => {
    for (let i = 0; i < params.steps; i++) {
      ctx.progress();
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return params.steps;
  },
  buffer: (params, ctx) => {
    const buffer = new ArrayBuffer(params.size);
    ctx.transferResult([buffer]);
    return buffer;
  },
  unclonable: () => ({ fn: () => 1 }),
};

/** Server under test on one end; the test drives the other end with raw envelopes. */
function setup(overrides: Partial<RpcServerOptions<TestSchema>> = {}) {
  const [scope, remote] = createFakePortPair();
  const received: Record<string, unknown>[] = [];
  remote.addEventListener('message', (event) => {
    received.push(event.data as Record<string, unknown>);
  });
  const log = vi.fn();
  const onInit = vi.fn((init: { label: string }, ports: readonly MessagePort[]) => ({
    label: init.label,
    ports: ports.length,
  }));
  const server = createRpcServer<TestSchema>(scope, { name: 'srv', onInit, handlers, log, ...overrides });
  let nextId = 1;
  return {
    server,
    scope,
    remote,
    received,
    log,
    onInit,
    hello: (init: unknown = { label: 'x' }, transfer: Transferable[] = []) => {
      remote.postMessage({ kind: 'hello', v: RPC_VERSION, init }, transfer);
    },
    req: (method: string, params: unknown, id = nextId++) => {
      remote.postMessage({ kind: 'req', id, method, params });
      return id;
    },
    cancel: (id: number) => {
      remote.postMessage({ kind: 'cancel', id });
    },
    responses: () => received.filter((message) => message['kind'] === 'res'),
    responseFor: (id: number) => received.find((message) => message['kind'] === 'res' && message['id'] === id),
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('handshake', () => {
  it('runs onInit with the init payload and transferred ports, then posts ready', async () => {
    const t = setup();
    const channel = new MessageChannel();
    t.hello({ label: 'main' }, [channel.port2]);
    await flush();
    expect(t.onInit).toHaveBeenCalledWith({ label: 'main' }, [channel.port2]);
    expect(t.received).toEqual([{ kind: 'ready', v: RPC_VERSION, info: { label: 'main', ports: 1 } }]);
    expect(t.server.initialized).toBe(true);
    expect(t.scope.started).toBe(true);
    channel.port1.close();
  });

  it('makes requests that arrive during an async init wait for it', async () => {
    let finishInit!: () => void;
    const t = setup({
      onInit: (init) =>
        new Promise((resolve) => {
          finishInit = () => {
            resolve({ label: init.label, ports: 0 });
          };
        }),
    });
    t.hello();
    const id = t.req('echo', { text: 'early' });
    await flush();
    expect(t.responses()).toHaveLength(0);
    finishInit();
    await flush();
    expect(t.received.map((message) => message['kind'])).toEqual(['ready', 'event', 'res']);
    expect(t.responseFor(id)).toEqual({ kind: 'res', id, ok: true, value: { text: 'early' } });
  });

  it('answers requests before hello with bad-request', async () => {
    const t = setup();
    const id = t.req('echo', { text: 'x' });
    await flush();
    expect(t.responseFor(id)).toMatchObject({ ok: false, error: { code: 'bad-request' } });
  });

  it('drops duplicate hellos and hellos of another protocol version', async () => {
    const t = setup();
    t.remote.postMessage({ kind: 'hello', v: RPC_VERSION + 1, init: {} });
    await flush();
    expect(t.received).toEqual([]);
    expect(t.log).toHaveBeenCalledWith('dropped hello with protocol version mismatch', { v: String(RPC_VERSION + 1) });
    t.hello();
    t.hello();
    await flush();
    expect(t.onInit).toHaveBeenCalledTimes(1);
    expect(t.log).toHaveBeenCalledWith('dropped duplicate hello');
  });

  it('rethrows an init failure out-of-band (→ the Worker error event) and fails requests', async () => {
    vi.useFakeTimers();
    const t = setup({
      onInit: () => {
        throw new Error('grammar load failed');
      },
    });
    t.hello();
    const id = t.req('echo', { text: 'x' });
    await flush();
    expect(t.received.some((message) => message['kind'] === 'ready')).toBe(false);
    expect(t.responseFor(id)).toMatchObject({ ok: false, error: { code: 'bad-request' } });
    expect(() => vi.runAllTimers()).toThrow('grammar load failed');
  });
});

describe('requests', () => {
  async function initialized(overrides: Partial<RpcServerOptions<TestSchema>> = {}) {
    const t = setup(overrides);
    t.hello();
    await flush();
    t.received.length = 0;
    return t;
  }

  it('answers with the handler result', async () => {
    const t = await initialized();
    const id = t.req('echo', { text: 'hi' });
    await flush();
    expect(t.responseFor(id)).toEqual({ kind: 'res', id, ok: true, value: { text: 'hi' } });
  });

  it('maps handler errors: RpcError keeps its code and data, anything else is handler-error', async () => {
    const t = await initialized();
    const plain = t.req('fail', { mode: 'plain' });
    const rpc = t.req('fail', { mode: 'rpc' });
    const thrownString = t.req('fail', { mode: 'string' });
    await flush();
    expect(t.responseFor(plain)).toEqual({
      kind: 'res',
      id: plain,
      ok: false,
      error: { code: 'handler-error', message: 'TypeError: boom' },
    });
    expect(t.responseFor(rpc)).toEqual({
      kind: 'res',
      id: rpc,
      ok: false,
      error: { code: 'api-error', message: 'upstream said no', data: { status: 503 } },
    });
    expect(t.responseFor(thrownString)).toMatchObject({ error: { code: 'handler-error', message: 'handler failed' } });
  });

  it('answers an unknown method with bad-request (inherited Object keys are not methods)', async () => {
    const t = await initialized();
    const unknown = t.req('nope', null);
    const inherited = t.req('toString', null);
    await flush();
    expect(t.responseFor(unknown)).toMatchObject({ ok: false, error: { code: 'bad-request' } });
    expect(t.responseFor(inherited)).toMatchObject({ ok: false, error: { code: 'bad-request' } });
  });

  it('cancel aborts the handler signal and answers cancelled', async () => {
    vi.useFakeTimers();
    const t = await initialized();
    const id = t.req('wait', { ms: 1_000 });
    await flush();
    t.cancel(id);
    await flush();
    expect(t.responseFor(id)).toMatchObject({ ok: false, error: { code: 'cancelled' } });
  });

  it('answers cancelled even when the handler ignores the signal and resolves', async () => {
    vi.useFakeTimers();
    const t = await initialized();
    const id = t.req('stubborn', null);
    await flush();
    t.cancel(id);
    await vi.advanceTimersByTimeAsync(10);
    expect(t.responses()).toEqual([
      { kind: 'res', id, ok: false, error: { code: 'cancelled', message: 'request cancelled' } },
    ]);
  });

  it('ignores cancels for unknown ids (the response may already be on its way)', async () => {
    const t = await initialized();
    t.cancel(12345);
    await flush();
    expect(t.log).not.toHaveBeenCalled();
  });

  it('throttles progress to one message per 25 ms per request', async () => {
    vi.useFakeTimers();
    const t = await initialized();
    const id = t.req('chatty', { steps: 10 });
    await vi.advanceTimersByTimeAsync(200);
    const progress = t.received.filter((message) => message['kind'] === 'progress');
    // Calls at 0,10,20,…,90 ms → sent at 0, 30, 60, 90.
    expect(progress).toHaveLength(4);
    expect(progress[0]).toEqual({ kind: 'progress', id });
    expect(t.responseFor(id)).toMatchObject({ ok: true, value: 10 });
  });

  it('emits events from handlers and from the server object', async () => {
    const t = await initialized();
    t.req('echo', { text: 'a' });
    t.server.emit('note', { text: 'outside' });
    await flush();
    expect(t.received.filter((message) => message['kind'] === 'event')).toEqual([
      { kind: 'event', topic: 'note', payload: { text: 'outside' } },
      { kind: 'event', topic: 'note', payload: { text: 'echo:a' } },
    ]);
  });

  it('transfers result buffers when asked', async () => {
    const t = await initialized();
    t.req('buffer', { size: 16 });
    await flush();
    const response = t.scope.sent.find((entry) => (entry.data as { kind: string }).kind === 'res');
    expect(response?.transfer).toHaveLength(1);
    expect(response?.transfer[0]).toBeInstanceOf(ArrayBuffer);
  });

  it('turns an unpostable result into handler-error', async () => {
    const t = await initialized();
    const id = t.req('unclonable', null);
    await flush();
    expect(t.responseFor(id)).toMatchObject({ ok: false, error: { code: 'handler-error' } });
  });

  it('drops a request whose id is already running', async () => {
    vi.useFakeTimers();
    const t = await initialized();
    t.req('wait', { ms: 50 }, 7);
    t.req('echo', { text: 'dup' }, 7);
    await vi.advanceTimersByTimeAsync(50);
    expect(t.responses()).toEqual([{ kind: 'res', id: 7, ok: true, value: 'done' }]);
    expect(t.log).toHaveBeenCalledWith('dropped duplicate request id', { id: 7 });
  });
});

describe('guards and lifecycle', () => {
  it.each([
    ['null', null],
    ['no kind', { id: 1 }],
    ['unknown kind', { kind: 'shutdown' }],
    ['a response (wrong direction)', { kind: 'res', id: 1, ok: true, value: 1 }],
    ['req without method', { kind: 'req', id: 1, params: null }],
    ['req with fractional id', { kind: 'req', id: 1.5, method: 'echo', params: null }],
    ['cancel with string id', { kind: 'cancel', id: '1' }],
  ])('drops %s', async (_label, message) => {
    const t = setup();
    t.hello();
    await flush();
    t.received.length = 0;
    expect(() => {
      t.scope.receive(message);
    }).not.toThrow();
    await flush();
    expect(t.received).toEqual([]);
    expect(t.log).toHaveBeenCalled();
  });

  it('logs messageerror without crashing', () => {
    const t = setup();
    t.scope.emitMessageError();
    expect(t.log).toHaveBeenCalledWith('messageerror');
  });

  it('dispose aborts running requests and stops listening', async () => {
    vi.useFakeTimers();
    let seenSignal: AbortSignal | undefined;
    const t = setup({
      handlers: {
        ...handlers,
        wait: async (params, ctx) => {
          seenSignal = ctx.signal;
          await abortable(params.ms, ctx.signal);
          return 'done' as const;
        },
      },
    });
    t.hello();
    await flush();
    t.req('wait', { ms: 1_000 });
    await flush();
    t.server.dispose();
    expect(seenSignal?.aborted).toBe(true);
    t.req('echo', { text: 'late' });
    await flush();
    expect(t.responses()).toEqual([]);
    expect(t.scope.listenerCount()).toBe(0);
    t.server.dispose();
  });
});

describe('client ↔ server', () => {
  function connect(ports: [MessagePort, MessagePort] | [FakePort, FakePort]) {
    const server = createRpcServer<TestSchema>(ports[1], {
      name: 'srv',
      onInit: (init, transferred) => ({ label: init.label, ports: transferred.length }),
      handlers,
    });
    const client = createRpcClient<TestSchema>(ports[0], {
      name: 'cli',
      init: { label: 'both' },
      handshakeTimeoutMs: 2_000,
    });
    return { server, client };
  }

  it('round-trips calls, errors, events and cancellation over fake ports', async () => {
    const { client } = connect(createFakePortPair());
    await expect(client.ready).resolves.toEqual({ label: 'both', ports: 0 });
    const notes: string[] = [];
    client.on('note', (payload) => notes.push(payload.text));
    await expect(client.call('echo', { text: 'x' })).resolves.toEqual({ text: 'x' });
    expect(notes).toEqual(['echo:x']);
    await expect(client.call('fail', { mode: 'rpc' })).rejects.toMatchObject({
      code: 'api-error',
      data: { status: 503 },
    });
    const controller = new AbortController();
    const waiting = client.call('wait', { ms: 5_000 }, { signal: controller.signal });
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('works over a real MessageChannel, including transferred buffers', async () => {
    const channel = new MessageChannel();
    const { client, server } = connect([channel.port1, channel.port2]);
    try {
      await expect(client.ready).resolves.toMatchObject({ label: 'both' });
      await expect(client.call('echo', { text: 'real' })).resolves.toEqual({ text: 'real' });
      const buffer = await client.call('buffer', { size: 32 });
      expect(buffer.byteLength).toBe(32);
      const controller = new AbortController();
      const waiting = client.call('wait', { ms: 5_000 }, { signal: controller.signal });
      setTimeout(() => {
        controller.abort();
      }, 5);
      await expect(waiting).rejects.toMatchObject({ code: 'cancelled' });
    } finally {
      client.dispose();
      server.dispose();
      channel.port1.close();
      channel.port2.close();
    }
  });
});
