import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createManagedWorker, type ManagedWorkerOptions, type ManagedWorkerState } from './managed.ts';
import type { RpcSchema } from './protocol.ts';
import { createRpcServer } from './server.ts';
import { createFakeWorker, flush, type FakePort, type FakeWorker } from './rpc.test-helpers.ts';

interface TestSchema extends RpcSchema {
  readonly init: { readonly generation: number };
  readonly ready: { readonly generation: number };
  readonly methods: {
    readonly echo: { readonly params: string; readonly result: string };
    readonly hang: { readonly params: null; readonly result: never };
    readonly whoami: { readonly params: null; readonly result: number };
  };
  readonly events: { readonly hello: { readonly generation: number } };
}

interface WorkerScript {
  /** Never answer the handshake (silent-hang class). */
  readonly silent?: boolean;
}

/** Spawns fake workers running a real RpcServer; `scripts[n]` customises generation n+1. */
function harness(scripts: WorkerScript[] = [], overrides: Partial<ManagedWorkerOptions<TestSchema>> = {}) {
  const workers: FakeWorker[] = [];
  const states: ManagedWorkerState[] = [];
  const spawn = vi.fn(() => {
    const script = scripts[workers.length] ?? {};
    const worker = createFakeWorker((scope: FakePort) => {
      if (script.silent === true) return;
      const server = createRpcServer<TestSchema>(scope, {
        name: 'fake',
        onInit: (init) => {
          queueMicrotask(() => {
            server.emit('hello', { generation: init.generation });
          });
          return { generation: init.generation };
        },
        handlers: {
          echo: (text) => text,
          hang: () => new Promise<never>(() => undefined),
          whoami: () => workers.length,
        },
        log: () => undefined,
      });
    });
    workers.push(worker);
    return worker;
  });
  const onRespawn = vi.fn();
  const onCrash = vi.fn();
  const managed = createManagedWorker<TestSchema>({
    name: 'managed',
    spawn,
    init: (generation) => ({ init: { generation } }),
    handshakeTimeoutMs: 1_000,
    onRespawn,
    onCrash,
    log: () => undefined,
    ...overrides,
  });
  managed.subscribe((state) => states.push(state));
  return { managed, workers, spawn, states, onRespawn, onCrash };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('createManagedWorker', () => {
  it('starts, handshakes and serves calls', async () => {
    const h = harness();
    expect(h.managed.getState()).toBe('starting');
    expect(h.managed.generation).toBe(1);
    await expect(h.managed.ready).resolves.toEqual({ generation: 1 });
    expect(h.managed.getState()).toBe('ready');
    expect(h.managed.readyInfo).toEqual({ generation: 1 });
    await expect(h.managed.call('echo', 'hi')).resolves.toBe('hi');
    expect(h.onRespawn).not.toHaveBeenCalled();
  });

  it('calls made while starting are delivered once ready', async () => {
    const h = harness();
    const call = h.managed.call('echo', 'early');
    await expect(call).resolves.toBe('early');
  });

  it('respawns after a Worker error event, failing in-flight calls with worker-crashed', async () => {
    const h = harness();
    await h.managed.ready;
    const inFlight = h.managed.call('hang', null).catch((error: unknown) => error);
    await flush();
    h.workers[0]?.fireError();
    expect(await inFlight).toMatchObject({ code: 'worker-crashed' });
    expect(h.workers[0]?.terminated).toBe(true);
    expect(h.managed.getState()).toBe('respawning');
    expect(h.onCrash).toHaveBeenCalledWith({ kind: 'error' }, 1);

    await vi.advanceTimersByTimeAsync(249);
    expect(h.spawn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.spawn).toHaveBeenCalledTimes(2);
    await flush();
    expect(h.managed.getState()).toBe('ready');
    expect(h.managed.generation).toBe(2);
    expect(h.onRespawn).toHaveBeenCalledWith({ generation: 2 }, 2);
    expect(h.states).toEqual(['ready', 'respawning', 'ready']);
    await expect(h.managed.call('whoami', null)).resolves.toBe(2);
  });

  it('parks calls made while respawning and sends them after onRespawn', async () => {
    const order: string[] = [];
    const h = harness([], {
      onRespawn: () => {
        order.push('onRespawn');
        void h.managed.call('echo', 'resent-stream').then((value) => order.push(value));
      },
    });
    await h.managed.ready;
    h.workers[0]?.fireError();
    const parked = h.managed.call('echo', 'parked').then((value) => {
      order.push(value);
      return value;
    });
    await vi.advanceTimersByTimeAsync(250);
    await expect(parked).resolves.toBe('parked');
    await flush();
    expect(order).toEqual(['onRespawn', 'resent-stream', 'parked']);
  });

  it('an onRespawn that disposes the manager fails the parked calls instead of sending them', async () => {
    const h = harness([], {
      onRespawn: () => {
        h.managed.dispose();
      },
    });
    await h.managed.ready;
    h.workers[0]?.fireError();
    const parked = h.managed.call('echo', 'parked').catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(250);
    expect(await parked).toMatchObject({ code: 'disposed' });
    expect(h.managed.getState()).toBe('disposed');
    expect(h.states).toEqual(['ready', 'respawning', 'disposed']);
    expect(h.workers[1]?.port.sent.some((entry) => (entry.data as { kind: string }).kind === 'req')).toBe(false);
  });

  it('a parked call honours its AbortSignal and is never sent', async () => {
    const h = harness();
    await h.managed.ready;
    h.workers[0]?.fireError();
    const controller = new AbortController();
    const parked = h.managed.call('echo', 'never', { signal: controller.signal });
    controller.abort();
    await expect(parked).rejects.toMatchObject({ code: 'cancelled' });
    await vi.advanceTimersByTimeAsync(250);
    await flush();
    const sentByMain = h.workers[1]?.port.sent.map((entry) => entry.data as { kind: string; params?: unknown });
    expect(sentByMain?.some((message) => message.kind === 'req')).toBe(false);
    const aborted = new AbortController();
    aborted.abort();
    h.workers[1]?.fireError();
    await expect(h.managed.call('echo', 'x', { signal: aborted.signal })).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('treats a watchdog timeout as a crash: the slow call gets timeout, the rest worker-crashed', async () => {
    const h = harness([], { budgets: { hang: 100 } });
    await h.managed.ready;
    const slow = h.managed.call('hang', null).catch((error: unknown) => error);
    const other = h.managed.call('hang', null, { budgetMs: 10_000 }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(100);
    expect(await slow).toMatchObject({ code: 'timeout' });
    expect(await other).toMatchObject({ code: 'worker-crashed' });
    expect(h.onCrash).toHaveBeenCalledWith({ kind: 'timeout', method: 'hang', budgetMs: 100 }, 1);
    await vi.advanceTimersByTimeAsync(250);
    await flush();
    expect(h.managed.getState()).toBe('ready');
  });

  it('respawns when the handshake never completes (silent hang)', async () => {
    const h = harness([{ silent: true }]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(h.onCrash).toHaveBeenCalledWith({ kind: 'handshake-timeout', timeoutMs: 1_000 }, 1);
    await vi.advanceTimersByTimeAsync(250);
    await expect(h.managed.ready).resolves.toEqual({ generation: 2 });
    // The first successful start is not a "respawn" for callers' purposes.
    expect(h.onRespawn).not.toHaveBeenCalled();
  });

  it('backs off exponentially and opens the circuit after 2 respawns within 30 s', async () => {
    const h = harness();
    await h.managed.ready;
    const spawnTimes: number[] = [];
    h.spawn.mockImplementation(
      ((original) => () => {
        spawnTimes.push(Date.now());
        return original();
      })(h.spawn.getMockImplementation() as () => FakeWorker),
    );
    const start = Date.now();

    h.workers[0]?.fireError();
    await vi.advanceTimersByTimeAsync(250);
    await flush();
    h.workers[1]?.fireError();
    await vi.advanceTimersByTimeAsync(500);
    await flush();
    expect(spawnTimes.map((time) => time - start)).toEqual([250, 750]);
    expect(h.managed.getState()).toBe('ready');

    const inFlight = h.managed.call('hang', null).catch((error: unknown) => error);
    await flush();
    h.workers[2]?.fireError();
    expect(h.managed.getState()).toBe('degraded');
    // In flight on the worker that died → worker-crashed; everything after → degraded.
    expect(await inFlight).toMatchObject({ code: 'worker-crashed' });
    expect(h.workers[2]?.terminated).toBe(true);
    await expect(h.managed.call('echo', 'x')).rejects.toMatchObject({ code: 'degraded' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.spawn).toHaveBeenCalledTimes(3);
    expect(h.states).toEqual(['ready', 'respawning', 'ready', 'respawning', 'ready', 'degraded']);
  });

  it('forgets respawns older than the window', async () => {
    const h = harness();
    await h.managed.ready;
    h.workers[0]?.fireError();
    await vi.advanceTimersByTimeAsync(250);
    h.workers[1]?.fireError();
    await vi.advanceTimersByTimeAsync(500);
    await vi.advanceTimersByTimeAsync(30_000);
    h.workers[2]?.fireError();
    expect(h.managed.getState()).toBe('respawning');
    // Only one respawn left in the window → back to the initial delay.
    await vi.advanceTimersByTimeAsync(250);
    await flush();
    expect(h.managed.getState()).toBe('ready');
    expect(h.spawn).toHaveBeenCalledTimes(4);
  });

  it('rejects ready with degraded when no worker ever starts', async () => {
    const h = harness([{ silent: true }, { silent: true }, { silent: true }]);
    const ready = h.managed.ready.catch((error: unknown) => error);
    const parked = h.managed.call('echo', 'x').catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(1_000 + 250 + 1_000 + 500 + 1_000);
    expect(await ready).toMatchObject({ code: 'degraded' });
    expect(await parked).toMatchObject({ code: 'degraded' });
    expect(h.managed.getState()).toBe('degraded');
  });

  it('carries calls issued during a failed handshake over to the next worker', async () => {
    const h = harness([{ silent: true }]);
    const early = h.managed.call('whoami', null);
    await vi.advanceTimersByTimeAsync(1_000 + 250);
    await expect(early).resolves.toBe(2);
    expect(h.workers[0]?.port.sent.some((entry) => (entry.data as { kind: string }).kind === 'req')).toBe(false);
  });

  it('fails parked calls with degraded when the circuit opens', async () => {
    const h = harness([{}, { silent: true }, { silent: true }]);
    await h.managed.ready;
    h.workers[0]?.fireError();
    await vi.advanceTimersByTimeAsync(250);
    // Generation 2 is handshaking (silent): calls issued now stay parked in the manager.
    const duringHandshake = h.managed.call('echo', 'x').catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(1_000);
    const duringBackoff = h.managed.call('echo', 'y').catch((error: unknown) => error);
    // Generation 3 also hangs → third crash in the window → degraded.
    await vi.advanceTimersByTimeAsync(500 + 1_000);
    expect(h.managed.getState()).toBe('degraded');
    expect(await duringHandshake).toMatchObject({ code: 'degraded' });
    expect(await duringBackoff).toMatchObject({ code: 'degraded' });
  });

  it('an onCrash that disposes the manager cancels the respawn', async () => {
    const h = harness([], {
      onCrash: () => {
        h.managed.dispose();
      },
    });
    await h.managed.ready;
    h.workers[0]?.fireError();
    expect(h.managed.getState()).toBe('disposed');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.spawn).toHaveBeenCalledTimes(1);
    expect(h.states).toEqual(['ready', 'disposed']);
  });

  it('treats spawn() throwing (e.g. CSP) as a crash', async () => {
    const h = harness();
    await h.managed.ready;
    h.spawn.mockImplementationOnce(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    h.workers[0]?.fireError();
    await vi.advanceTimersByTimeAsync(250);
    await flush();
    expect(h.onCrash).toHaveBeenCalledWith({ kind: 'spawn-failed' }, 2);
    expect(h.managed.getState()).toBe('respawning');
  });

  it('a spawn failure on the very first start respawns too', async () => {
    const spawnError = vi.fn(() => {
      throw new Error('blocked');
    });
    const onCrash = vi.fn();
    const managed = createManagedWorker<TestSchema>({
      name: 'blocked',
      spawn: spawnError,
      init: (generation) => ({ init: { generation } }),
      onCrash,
      log: () => undefined,
    });
    const ready = managed.ready.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(250 + 500);
    expect(spawnError).toHaveBeenCalledTimes(3);
    expect(onCrash).toHaveBeenCalledTimes(3);
    expect(managed.getState()).toBe('degraded');
    expect(await ready).toMatchObject({ code: 'degraded' });
  });

  it('re-creates the init payload (and its transferables) for every generation', async () => {
    const init = vi.fn((generation: number) => ({ init: { generation }, transfer: [new MessageChannel().port2] }));
    const h = harness([], { init });
    await h.managed.ready;
    h.workers[0]?.fireError();
    await vi.advanceTimersByTimeAsync(250);
    await flush();
    expect(init.mock.calls.map(([generation]) => generation)).toEqual([1, 2]);
    expect(h.workers[1]?.port.sent[0]?.transfer).toHaveLength(1);
  });

  it('keeps event listeners across respawns', async () => {
    const onEvent = vi.fn();
    const h = harness([], { onEvent });
    const hello = vi.fn();
    h.managed.on('hello', hello);
    await h.managed.ready;
    await flush();
    h.workers[0]?.fireError();
    await vi.advanceTimersByTimeAsync(250);
    await flush();
    expect(hello.mock.calls).toEqual([[{ generation: 1 }], [{ generation: 2 }]]);
    expect(onEvent).toHaveBeenCalledWith({ topic: 'hello', payload: { generation: 2 } });
  });

  it('ignores crash signals from a superseded worker', async () => {
    const h = harness();
    await h.managed.ready;
    const first = h.workers[0];
    first?.fireError();
    await vi.advanceTimersByTimeAsync(250);
    await flush();
    first?.fireError();
    expect(h.managed.getState()).toBe('ready');
    expect(h.onCrash).toHaveBeenCalledTimes(1);
  });

  it('dispose terminates the worker, fails everything with disposed and cancels a pending respawn', async () => {
    const h = harness();
    await h.managed.ready;
    const inFlight = h.managed.call('hang', null).catch((error: unknown) => error);
    await flush();
    h.managed.dispose();
    expect(await inFlight).toMatchObject({ code: 'disposed' });
    expect(h.workers[0]?.terminated).toBe(true);
    expect(h.managed.getState()).toBe('disposed');
    await expect(h.managed.call('echo', 'x')).rejects.toMatchObject({ code: 'disposed' });

    const h2 = harness();
    await h2.managed.ready;
    h2.workers[0]?.fireError();
    const parked = h2.managed.call('echo', 'x').catch((error: unknown) => error);
    h2.managed.dispose();
    expect(await parked).toMatchObject({ code: 'disposed' });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h2.spawn).toHaveBeenCalledTimes(1);
    h2.managed.dispose();
  });

  it('dispose before the first ready rejects ready', async () => {
    const h = harness([{ silent: true }]);
    const ready = h.managed.ready.catch((error: unknown) => error);
    h.managed.dispose();
    expect(await ready).toMatchObject({ code: 'disposed' });
  });

  describe('throwing or re-entrant state subscribers', () => {
    /**
     * The subscriber's error is rethrown out-of-band (a 0 ms timer), so it is reported, not swallowed. The
     * fake clock bumps a 0 ms timer created during a tick to 1 ms, hence the 1 ms advance.
     */
    function expectReported(message: string): void {
      expect(() => vi.advanceTimersByTime(1)).toThrow(message);
    }

    it('cannot stop a respawn from being scheduled', async () => {
      const h = harness();
      await h.managed.ready;
      const after = vi.fn();
      h.managed.subscribe((state) => {
        if (state === 'respawning') throw new Error('subscriber bug');
      });
      h.managed.subscribe(after);
      h.workers[0]?.fireError();
      expect(h.managed.getState()).toBe('respawning');
      expect(after).toHaveBeenCalledWith('respawning');
      expectReported('subscriber bug');
      const parked = h.managed.call('whoami', null);
      await vi.advanceTimersByTimeAsync(250);
      await expect(parked).resolves.toBe(2);
      expect(h.managed.getState()).toBe('ready');
    });

    it('cannot stop the first ready from settling or parked calls from being sent', async () => {
      const h = harness();
      h.managed.subscribe((state) => {
        if (state === 'ready') throw new Error('subscriber bug');
      });
      const early = h.managed.call('echo', 'early');
      await expect(h.managed.ready).resolves.toEqual({ generation: 1 });
      await expect(early).resolves.toBe('early');
      expectReported('subscriber bug');
    });

    it('cannot stop calls parked during a respawn from being sent', async () => {
      const h = harness();
      await h.managed.ready;
      h.managed.subscribe((state) => {
        if (state === 'ready') throw new Error('subscriber bug');
      });
      h.workers[0]?.fireError();
      const parked = h.managed.call('echo', 'parked');
      await vi.advanceTimersByTimeAsync(250);
      await expect(parked).resolves.toBe('parked');
      expect(h.onRespawn).toHaveBeenCalledTimes(1);
      expectReported('subscriber bug');
    });

    it('cannot stop parked calls and ready from failing when the circuit opens', async () => {
      const h = harness([{ silent: true }], { maxRespawns: 0 });
      h.managed.subscribe((state) => {
        if (state === 'degraded') throw new Error('subscriber bug');
      });
      const ready = h.managed.ready.catch((error: unknown) => error);
      const parked = h.managed.call('echo', 'x').catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(h.managed.getState()).toBe('degraded');
      expect(await ready).toMatchObject({ code: 'degraded' });
      expect(await parked).toMatchObject({ code: 'degraded' });
      expectReported('subscriber bug');
    });

    it('runs after the transition is complete, so re-entering the manager is safe', async () => {
      const h = harness();
      await h.managed.ready;
      const later: ManagedWorkerState[] = [];
      h.managed.subscribe((state) => {
        if (state === 'respawning') h.managed.dispose();
      });
      h.managed.subscribe((state) => later.push(state));
      h.workers[0]?.fireError();
      expect(h.managed.getState()).toBe('disposed');
      // The disposing subscriber's nested notification superseded 'respawning' for later subscribers.
      expect(later).toEqual(['disposed']);
      expect(h.states).toEqual(['ready', 'respawning', 'disposed']);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(h.spawn).toHaveBeenCalledTimes(1);
    });

    it('a subscriber that calls on ready is sent after the calls parked before it', async () => {
      const h = harness();
      h.managed.subscribe((state) => {
        if (state === 'ready') void h.managed.call('echo', 'from-subscriber');
      });
      const early = h.managed.call('echo', 'parked');
      await h.managed.ready;
      await early;
      await flush();
      const requests = h.workers[0]?.port.sent
        .map((entry) => entry.data as { kind: string; params?: unknown })
        .filter((message) => message.kind === 'req')
        .map((message) => message.params);
      expect(requests).toEqual(['parked', 'from-subscriber']);
    });
  });

  describe('circuit breaker with a handshake timeout longer than half the window', () => {
    it('degrades after maxRespawns + 1 consecutive failed starts, however long they take', async () => {
      const silent = Array.from({ length: 5 }, () => ({ silent: true }));
      const h = harness(silent, { handshakeTimeoutMs: 20_000 });
      const ready = h.managed.ready.catch((error: unknown) => error);
      const parked = h.managed.call('echo', 'x').catch((error: unknown) => error);
      // 20 s handshake, 250 ms backoff, 20 s, 500 ms, 20 s: the first crash has left the 30 s window by the third.
      await vi.advanceTimersByTimeAsync(20_000 + 250 + 20_000 + 500 + 20_000);
      expect(h.managed.getState()).toBe('degraded');
      expect(h.spawn).toHaveBeenCalledTimes(3);
      expect(await ready).toMatchObject({ code: 'degraded' });
      expect(await parked).toMatchObject({ code: 'degraded' });
      await vi.advanceTimersByTimeAsync(120_000);
      expect(h.spawn).toHaveBeenCalledTimes(3);
    });

    it('a successful start resets the failed-start count', async () => {
      const h = harness([{}, {}, { silent: true }, { silent: true }], { handshakeTimeoutMs: 20_000 });
      await h.managed.ready;
      h.workers[0]?.fireError();
      await vi.advanceTimersByTimeAsync(250);
      await flush();
      expect(h.managed.getState()).toBe('ready');
      await vi.advanceTimersByTimeAsync(60_000);
      // Generation 2 started fine; it now crashes, and generations 3 and 4 never start.
      h.workers[1]?.fireError();
      await vi.advanceTimersByTimeAsync(250 + 20_000 + 500 + 20_000);
      // Two failed starts in a row (not three) and one respawn left in the window: keep trying.
      expect(h.managed.generation).toBe(4);
      expect(h.managed.getState()).toBe('respawning');
      await vi.advanceTimersByTimeAsync(1_000);
      await flush();
      expect(h.managed.getState()).toBe('ready');
      expect(h.managed.generation).toBe(5);
    });

    it('backs off from the failed-start count when the window has forgotten the earlier crashes', async () => {
      const silent = Array.from({ length: 3 }, () => ({ silent: true }));
      const h = harness(silent, { handshakeTimeoutMs: 40_000 });
      await vi.advanceTimersByTimeAsync(40_000);
      expect(h.spawn).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(250);
      expect(h.spawn).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(40_000 + 499);
      expect(h.spawn).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(h.spawn).toHaveBeenCalledTimes(3);
    });
  });

  it('state subscriptions can be removed', async () => {
    const h = harness();
    const listener = vi.fn();
    const off = h.managed.subscribe(listener);
    off();
    await h.managed.ready;
    expect(listener).not.toHaveBeenCalled();
  });
});
