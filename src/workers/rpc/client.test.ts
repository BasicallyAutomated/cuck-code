import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RpcError, createRpcClient, isRpcError, type RpcClientOptions } from './client.ts';
import { RPC_VERSION, type RpcSchema } from './protocol.ts';
import { createFakePortPair, flush, sentKinds } from './rpc.test-helpers.ts';

interface TestSchema extends RpcSchema {
  readonly init: { readonly seed: number };
  readonly ready: { readonly worker: string };
  readonly methods: {
    readonly echo: { readonly params: { readonly text: string }; readonly result: { readonly text: string } };
    readonly work: { readonly params: { readonly size: number }; readonly result: number };
    readonly ping: { readonly params: null; readonly result: 'pong' };
  };
  readonly events: {
    readonly tick: { readonly n: number };
    readonly done: null;
  };
}

/**
 * A scripted "worker" on the far end: records what it receives, answers on demand. Lets each test
 * control exactly when ready/res/progress/event arrive.
 */
function setup(overrides: Partial<RpcClientOptions<TestSchema>> = {}) {
  const [port, remote] = createFakePortPair();
  const received: Record<string, unknown>[] = [];
  remote.addEventListener('message', (event) => {
    received.push(event.data as Record<string, unknown>);
  });
  const log = vi.fn();
  const onCrash = vi.fn();
  const client = createRpcClient<TestSchema>(port, {
    name: 'test',
    init: { seed: 7 },
    handshakeTimeoutMs: 1_000,
    log,
    onCrash,
    ...overrides,
  });
  const reqs = () => received.filter((message) => message['kind'] === 'req');
  const lastReqId = () => reqs().at(-1)?.['id'] as number;
  return {
    client,
    port,
    remote,
    received,
    reqs,
    lastReqId,
    log,
    onCrash,
    ready: (info: unknown = { worker: 'w1' }) => {
      remote.postMessage({ kind: 'ready', v: RPC_VERSION, info });
    },
    respond: (id: number, value: unknown) => {
      remote.postMessage({ kind: 'res', id, ok: true, value });
    },
    fail: (id: number, error: unknown) => {
      remote.postMessage({ kind: 'res', id, ok: false, error });
    },
    progress: (id: number) => {
      remote.postMessage({ kind: 'progress', id });
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('handshake', () => {
  it('sends hello with the init payload and protocol version, and resolves ready with the info', async () => {
    const t = setup();
    await flush();
    expect(t.received[0]).toEqual({ kind: 'hello', v: RPC_VERSION, init: { seed: 7 } });
    expect(t.client.state).toBe('handshaking');
    t.ready({ worker: 'w1' });
    await expect(t.client.ready).resolves.toEqual({ worker: 'w1' });
    expect(t.client.state).toBe('ready');
    expect(t.port.started).toBe(true);
  });

  it('transfers the init transferables with hello', async () => {
    const channel = new MessageChannel();
    const t = setup({ transfer: [channel.port2] });
    expect(t.port.sent[0]?.transfer).toEqual([channel.port2]);
    channel.port1.close();
    await flush();
  });

  it('holds calls until ready, runs onReady first, then sends them in order', async () => {
    const order: string[] = [];
    const t = setup({ onReady: () => order.push('onReady') });
    const first = t.client.call('echo', { text: 'a' });
    const second = t.client.call('ping', null);
    await flush();
    expect(t.reqs()).toHaveLength(0);
    expect(t.client.pendingCount).toBe(2);
    t.remote.addEventListener('message', (event) => {
      const data = event.data as { kind: string; method?: string };
      if (data.kind === 'req') order.push(String(data.method));
    });
    t.ready();
    await flush();
    expect(order).toEqual(['onReady', 'echo', 'ping']);
    t.respond(t.reqs()[0]?.['id'] as number, { text: 'a' });
    t.respond(t.reqs()[1]?.['id'] as number, 'pong');
    await expect(first).resolves.toEqual({ text: 'a' });
    await expect(second).resolves.toBe('pong');
    expect(t.client.pendingCount).toBe(0);
  });

  it('calls issued inside onReady go out before the queued ones', async () => {
    const t = setup({
      onReady: () => {
        void t.client.call('ping', null);
      },
    });
    void t.client.call('echo', { text: 'queued' });
    t.ready();
    await flush();
    expect(t.reqs().map((req) => req['method'])).toEqual(['ping', 'echo']);
  });

  it('times out: rejects ready and queued calls, reports the crash, refuses later calls', async () => {
    vi.useFakeTimers();
    const t = setup();
    const call = t.client.call('ping', null);
    const readyResult = t.client.ready.catch((error: unknown) => error);
    const callResult = call.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await readyResult).toMatchObject({ code: 'timeout' });
    expect(await callResult).toMatchObject({ code: 'worker-crashed' });
    expect(t.onCrash).toHaveBeenCalledWith({ kind: 'handshake-timeout', timeoutMs: 1_000 });
    expect(t.client.state).toBe('failed');
    await expect(t.client.call('ping', null)).rejects.toMatchObject({ code: 'worker-crashed' });
    // A late ready is ignored.
    t.ready();
    await flush();
    expect(t.client.state).toBe('failed');
  });

  it('fails the handshake on a protocol version mismatch', async () => {
    const t = setup();
    t.remote.postMessage({ kind: 'ready', v: RPC_VERSION + 1, info: {} });
    await expect(t.client.ready).rejects.toMatchObject({ code: 'bad-request' });
    expect(t.onCrash).toHaveBeenCalledWith({ kind: 'bad-handshake' });
  });

  it('reports an unsendable hello as a bad handshake', async () => {
    const t = setup({ init: { seed: 1, fn: () => 1 } as unknown as { seed: number } });
    await expect(t.client.ready).rejects.toMatchObject({ code: 'bad-request' });
    expect(t.onCrash).toHaveBeenCalledWith({ kind: 'bad-handshake' });
  });

  it('keeps ready observed internally, so nobody awaiting it is not an unhandled rejection', async () => {
    vi.useFakeTimers();
    // Vitest fails the run on any unhandled rejection, so reaching the end of this test is the assertion.
    const t = setup();
    await vi.advanceTimersByTimeAsync(1_000);
    await flush();
    expect(t.client.state).toBe('failed');
  });
});

describe('calls', () => {
  async function readyClient(overrides: Partial<RpcClientOptions<TestSchema>> = {}) {
    const t = setup(overrides);
    t.ready();
    await t.client.ready;
    return t;
  }

  it('resolves results and rejects error responses with code, message and data', async () => {
    const t = await readyClient();
    const ok = t.client.call('work', { size: 1 });
    await flush();
    t.respond(t.lastReqId(), 42);
    await expect(ok).resolves.toBe(42);

    const bad = t.client.call('work', { size: 2 });
    await flush();
    t.fail(t.lastReqId(), { code: 'api-error', message: 'nope', data: { status: 503 } });
    const error = await bad.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RpcError);
    expect(error).toMatchObject({ code: 'api-error', message: 'nope', data: { status: 503 } });
    expect(isRpcError(error, 'api-error')).toBe(true);
    expect(isRpcError(error, 'timeout')).toBe(false);
  });

  it('uses fresh positive request ids', async () => {
    const t = await readyClient();
    void t.client.call('ping', null);
    void t.client.call('ping', null);
    await flush();
    const ids = t.reqs().map((req) => req['id']);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) expect(id).toBeGreaterThan(0);
  });

  it('passes call transferables to postMessage', async () => {
    const t = await readyClient();
    const buffer = new ArrayBuffer(8);
    void t.client.call('work', { size: 8 }, { transfer: [buffer] });
    expect(t.port.sent.at(-1)?.transfer).toEqual([buffer]);
  });

  it('rejects non-cloneable params with bad-request instead of throwing', async () => {
    const t = await readyClient();
    const call = t.client.call('echo', { text: 'x', extra: () => 1 } as unknown as { text: string });
    await expect(call).rejects.toMatchObject({ code: 'bad-request' });
    expect(t.client.pendingCount).toBe(0);
  });

  describe('cancellation', () => {
    it('rejects at once for an already-aborted signal and sends nothing', async () => {
      const t = await readyClient();
      const controller = new AbortController();
      controller.abort();
      await expect(t.client.call('ping', null, { signal: controller.signal })).rejects.toMatchObject({
        code: 'cancelled',
      });
      expect(t.reqs()).toHaveLength(0);
    });

    it('cancels a queued call without ever sending it', async () => {
      const t = setup();
      const controller = new AbortController();
      const call = t.client.call('ping', null, { signal: controller.signal });
      controller.abort();
      await expect(call).rejects.toMatchObject({ code: 'cancelled' });
      t.ready();
      await flush();
      expect(t.reqs()).toHaveLength(0);
      expect(sentKinds(t.port)).not.toContain('cancel');
    });

    it('sends cancel for an in-flight call, rejects it, and drops the late response silently', async () => {
      const t = await readyClient();
      const controller = new AbortController();
      const call = t.client.call('work', { size: 1 }, { signal: controller.signal });
      await flush();
      const id = t.lastReqId();
      controller.abort();
      await expect(call).rejects.toMatchObject({ code: 'cancelled' });
      await flush();
      expect(t.received.at(-1)).toEqual({ kind: 'cancel', id });
      t.log.mockClear();
      // The server may still be mid-request: progress, then its one response (FIFO channel).
      t.progress(id);
      t.fail(id, { code: 'cancelled', message: 'request cancelled' });
      await flush();
      expect(t.log).not.toHaveBeenCalled();
    });

    it('detaches its abort listener once settled', async () => {
      const t = await readyClient();
      const controller = new AbortController();
      const remove = vi.spyOn(controller.signal, 'removeEventListener');
      const call = t.client.call('ping', null, { signal: controller.signal });
      await flush();
      t.respond(t.lastReqId(), 'pong');
      await call;
      expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
      controller.abort();
      await flush();
      expect(sentKinds(t.port)).not.toContain('cancel');
    });
  });

  describe('watchdog', () => {
    it('rejects with timeout after the budget, cancels in the worker and reports a crash', async () => {
      vi.useFakeTimers();
      const t = await readyClient();
      const call = t.client.call('work', { size: 1 }, { budgetMs: 100 });
      const result = call.catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(99);
      expect(t.onCrash).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(await result).toMatchObject({ code: 'timeout' });
      expect(t.onCrash).toHaveBeenCalledWith({ kind: 'timeout', method: 'work', budgetMs: 100 });
      await flush();
      expect(t.received.at(-1)).toMatchObject({ kind: 'cancel' });
    });

    it('is reset by progress messages', async () => {
      vi.useFakeTimers();
      const t = await readyClient();
      const call = t.client.call('work', { size: 1 }, { budgetMs: 100 });
      await flush();
      const id = t.lastReqId();
      for (let i = 0; i < 5; i++) {
        await vi.advanceTimersByTimeAsync(80);
        t.progress(id);
        await flush();
      }
      // 400 ms in, well past one budget, still alive.
      t.respond(id, 5);
      await expect(call).resolves.toBe(5);
      expect(t.onCrash).not.toHaveBeenCalled();
    });

    it('takes per-method budgets, optionally computed from the params', async () => {
      vi.useFakeTimers();
      const t = await readyClient({ budgets: { work: (params) => 100 + params.size, ping: 50 } });
      const small = t.client.call('work', { size: 0 }).catch((error: unknown) => error);
      const large = t.client.call('work', { size: 400 }).catch((error: unknown) => error);
      const ping = t.client.call('ping', null).catch((error: unknown) => error);
      const unbudgeted = t.client.call('echo', { text: 'x' });
      await vi.advanceTimersByTimeAsync(50);
      expect(await ping).toMatchObject({ code: 'timeout' });
      await vi.advanceTimersByTimeAsync(50);
      expect(await small).toMatchObject({ code: 'timeout' });
      await vi.advanceTimersByTimeAsync(399);
      expect(t.client.pendingCount).toBe(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(await large).toMatchObject({ code: 'timeout' });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(t.client.pendingCount).toBe(1);
      const echoId = t.reqs().find((req) => req['method'] === 'echo')?.['id'] as number;
      t.respond(echoId, { text: 'x' });
      await expect(unbudgeted).resolves.toEqual({ text: 'x' });
    });

    it('a per-call budget overrides the method default', async () => {
      vi.useFakeTimers();
      const t = await readyClient({ budgets: { ping: 50 } });
      const call = t.client.call('ping', null, { budgetMs: 500 }).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(100);
      expect(t.client.pendingCount).toBe(1);
      await vi.advanceTimersByTimeAsync(400);
      expect(await call).toMatchObject({ code: 'timeout' });
    });

    it('does not start the budget until the request is actually sent', async () => {
      vi.useFakeTimers();
      const t = setup();
      const call = t.client.call('ping', null, { budgetMs: 100 });
      await vi.advanceTimersByTimeAsync(500);
      expect(t.client.pendingCount).toBe(1);
      t.ready();
      await vi.advanceTimersByTimeAsync(50);
      t.respond(t.lastReqId(), 'pong');
      await expect(call).resolves.toBe('pong');
    });

    it('grants one grace period when the timer itself fired late (blocked main thread)', async () => {
      vi.useFakeTimers();
      const t = await readyClient();
      const call = t.client.call('work', { size: 1 }, { budgetMs: 100 });
      const result = call.catch((error: unknown) => error);
      await flush();
      // The main thread "freezes" for 400 ms: the clock jumps, then the timer fires late.
      const realNow = performance.now.bind(performance);
      const now = vi.spyOn(performance, 'now').mockImplementation(() => realNow() + 400);
      await vi.advanceTimersByTimeAsync(100);
      expect(t.client.pendingCount).toBe(1);
      expect(t.onCrash).not.toHaveBeenCalled();
      now.mockRestore();
      // The grace period expires on time: now it is a real timeout.
      await vi.advanceTimersByTimeAsync(100);
      expect(await result).toMatchObject({ code: 'timeout' });
    });
  });
});

describe('events', () => {
  it('delivers events to topic listeners and onEvent, and unsubscribes', async () => {
    const onEvent = vi.fn();
    const t = setup({ onEvent });
    t.ready();
    await t.client.ready;
    const tick = vi.fn();
    const off = t.client.on('tick', tick);
    t.remote.postMessage({ kind: 'event', topic: 'tick', payload: { n: 1 } });
    await flush();
    expect(tick).toHaveBeenCalledWith({ n: 1 });
    expect(onEvent).toHaveBeenCalledWith({ topic: 'tick', payload: { n: 1 } });
    off();
    t.remote.postMessage({ kind: 'event', topic: 'tick', payload: { n: 2 } });
    await flush();
    expect(tick).toHaveBeenCalledTimes(1);
    expect(onEvent).toHaveBeenCalledTimes(2);
  });

  it('isolates a throwing listener and rethrows its error out-of-band', async () => {
    vi.useFakeTimers();
    const t = setup();
    const after = vi.fn();
    t.client.on('done', () => {
      throw new Error('listener bug');
    });
    t.client.on('done', after);
    t.remote.postMessage({ kind: 'event', topic: 'done', payload: null });
    await flush();
    expect(after).toHaveBeenCalledTimes(1);
    expect(() => vi.runAllTimers()).toThrow('listener bug');
  });

  it('drops topics outside the declared list', async () => {
    const onEvent = vi.fn();
    const t = setup({ onEvent, topics: ['tick'] });
    t.remote.postMessage({ kind: 'event', topic: 'surprise', payload: 1 });
    t.remote.postMessage({ kind: 'event', topic: 'tick', payload: { n: 1 } });
    await flush();
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(t.log).toHaveBeenCalledWith('dropped event with unknown topic', { topic: 'surprise' });
  });
});

describe('guards', () => {
  it.each([
    ['null', null],
    ['a string', 'ready'],
    ['no kind', { id: 1 }],
    ['numeric kind', { kind: 5 }],
    ['unknown kind', { kind: 'shutdown' }],
    ['a request (wrong direction)', { kind: 'req', id: 1, method: 'x', params: null }],
    ['res without id', { kind: 'res', ok: true, value: 1 }],
    ['res with string id', { kind: 'res', id: '1', ok: true, value: 1 }],
    ['res without ok', { kind: 'res', id: 1, value: 1 }],
    ['progress with negative id', { kind: 'progress', id: -1 }],
    ['event without topic', { kind: 'event', payload: 1 }],
  ])('drops %s without throwing or settling anything', async (_label, message) => {
    const t = setup();
    t.ready();
    await t.client.ready;
    const call = t.client.call('ping', null);
    await flush();
    t.log.mockClear();
    expect(() => {
      t.port.receive(message);
    }).not.toThrow();
    expect(t.log).toHaveBeenCalled();
    expect(t.client.pendingCount).toBe(1);
    t.respond(t.lastReqId(), 'pong');
    await expect(call).resolves.toBe('pong');
  });

  it('drops responses and progress for unknown ids (logged), and duplicate readies', async () => {
    const t = setup();
    t.ready();
    await t.client.ready;
    t.respond(999, 'x');
    t.progress(998);
    t.ready();
    await flush();
    expect(t.log).toHaveBeenCalledWith('dropped res for unknown id', { id: 999 });
    expect(t.log).toHaveBeenCalledWith('dropped progress for unknown id', { id: 998 });
    expect(t.log).toHaveBeenCalledWith('dropped unexpected ready', { state: 'ready' });
  });

  it('rejects a call whose error response is malformed', async () => {
    const t = setup();
    t.ready();
    await t.client.ready;
    const call = t.client.call('ping', null);
    await flush();
    t.fail(t.lastReqId(), { message: 'no code' });
    await expect(call).rejects.toMatchObject({ code: 'bad-request' });
  });

  it('messageerror rejects everything in flight with worker-crashed and reports a crash', async () => {
    const t = setup();
    t.ready();
    await t.client.ready;
    const first = t.client.call('ping', null);
    const second = t.client.call('work', { size: 1 });
    await flush();
    t.port.emitMessageError();
    await expect(first).rejects.toMatchObject({ code: 'worker-crashed' });
    await expect(second).rejects.toMatchObject({ code: 'worker-crashed' });
    expect(t.onCrash).toHaveBeenCalledWith({ kind: 'messageerror' });
  });

  it('uses a dev-only console logger by default', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const [port] = createFakePortPair();
    createRpcClient<TestSchema>(port, { name: 'quiet', init: { seed: 0 }, handshakeTimeoutMs: 1_000 });
    port.receive({ kind: 'bogus' });
    await flush();
    if (import.meta.env.DEV) {
      expect(warn).toHaveBeenCalledWith('[rpc:quiet] dropped message of unexpected kind', { kind: 'bogus' });
    } else {
      expect(warn).not.toHaveBeenCalled();
    }
  });
});

describe('dispose', () => {
  let t: ReturnType<typeof setup>;

  beforeEach(() => {
    t = setup();
  });

  it('rejects ready and pending calls, detaches, and refuses new calls', async () => {
    const call = t.client.call('ping', null);
    t.client.dispose();
    await expect(t.client.ready).rejects.toMatchObject({ code: 'disposed' });
    await expect(call).rejects.toMatchObject({ code: 'disposed' });
    await expect(t.client.call('ping', null)).rejects.toMatchObject({ code: 'disposed' });
    expect(t.client.state).toBe('disposed');
    expect(t.port.listenerCount()).toBe(0);
    t.client.dispose();
  });

  it('accepts a custom code (e.g. worker-crashed when the owner kills the worker)', async () => {
    t.ready();
    await t.client.ready;
    const call = t.client.call('ping', null);
    await flush();
    t.client.dispose('worker-crashed');
    await expect(call).rejects.toMatchObject({ code: 'worker-crashed' });
  });
});
