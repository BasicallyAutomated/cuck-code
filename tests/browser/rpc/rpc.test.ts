/**
 * The RPC runtime against a REAL module worker in a real engine: handshake, calls, cancellation,
 * events, progress, the watchdog, and respawn/circuit-breaker behaviour.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createManagedWorker,
  type ManagedWorker,
  type ManagedWorkerOptions,
  type WorkerLike,
} from '../../../src/workers/rpc/managed.ts';
import type { EchoSchema } from './echo.schema.ts';

function spawnEcho(): WorkerLike {
  // Statically analysable form: Vite bundles the worker as its own file in production builds.
  return new Worker(new URL('./echo.worker.ts', import.meta.url), { type: 'module' });
}

const live: ManagedWorker<EchoSchema>[] = [];

function start(overrides: Partial<ManagedWorkerOptions<EchoSchema>> = {}): ManagedWorker<EchoSchema> {
  const managed = createManagedWorker<EchoSchema>({
    name: 'echo',
    spawn: spawnEcho,
    init: () => ({ init: { greeting: 'hi', failInit: false } }),
    // Generous: the dev server transforms the worker on first request.
    handshakeTimeoutMs: 15_000,
    backoffInitialMs: 50,
    log: () => undefined,
    ...overrides,
  });
  live.push(managed);
  return managed;
}

afterEach(() => {
  for (const managed of live.splice(0)) managed.dispose();
});

describe('RPC over a real worker', () => {
  it('handshakes and answers calls with structured-clone fidelity', async () => {
    const managed = start();
    const info = await managed.ready;
    expect(info.greeting).toBe('hi');
    expect(info.instance).toMatch(/^[0-9a-z]+$/);
    expect(managed.getState()).toBe('ready');
    const payload = { when: new Date(0), tags: new Map([['a', 1]]), nested: [{ deep: [1, 2, 3] }], none: null };
    await expect(managed.call('echo', payload)).resolves.toEqual(payload);
  });

  it('transfers ports with hello and buffers with results', async () => {
    const side = new MessageChannel();
    const fromWorker = new Promise<unknown>((resolve) => {
      side.port1.onmessage = (event: MessageEvent) => {
        resolve(event.data);
      };
    });
    const managed = start({
      init: () => ({ init: { greeting: 'ports', failInit: false, sidePort: side.port2 }, transfer: [side.port2] }),
    });
    const info = await managed.ready;
    await expect(fromWorker).resolves.toEqual({ from: info.instance });
    const buffer = await managed.call('buffer', { size: 64 });
    expect(buffer.byteLength).toBe(64);
    expect(new Uint8Array(buffer)[63]).toBe(7);
    side.port1.close();
  });

  it('cancels: the call rejects at once and the worker sees the abort', async () => {
    const managed = start();
    await managed.ready;
    const controller = new AbortController();
    const started = performance.now();
    const call = managed.call('slow', { ms: 10_000 }, { signal: controller.signal });
    setTimeout(() => {
      controller.abort();
    }, 20);
    await expect(call).rejects.toMatchObject({ code: 'cancelled' });
    expect(performance.now() - started).toBeLessThan(2_000);
    await expect.poll(() => managed.call('cancelledCount', null)).toBe(1);
  });

  it('delivers events in order before the result', async () => {
    const managed = start();
    await managed.ready;
    const seen: number[] = [];
    managed.on('tick', (payload) => seen.push(payload.n));
    await expect(managed.call('ticks', { count: 5 })).resolves.toBe(5);
    expect(seen).toEqual([1, 2, 3, 4, 5]);
  });

  it('progress keeps a long call alive past its budget', async () => {
    const managed = start({ budgets: { progressing: 150 } });
    await managed.ready;
    // 8 × 50 ms = 400 ms total, far beyond the 150 ms budget, but never silent for 150 ms.
    await expect(managed.call('progressing', { steps: 8, intervalMs: 50 })).resolves.toBe(8);
    expect(managed.getState()).toBe('ready');
  });

  it('watchdog: a wedged worker times out, is replaced, and onRespawn runs on the new one', async () => {
    const onRespawn = vi.fn();
    const onCrash = vi.fn();
    const managed = start({ onRespawn, onCrash });
    const first = await managed.ready;
    const result = managed.call('spin', { ms: 5_000 }, { budgetMs: 200 });
    await expect(result).rejects.toMatchObject({ code: 'timeout' });
    expect(onCrash).toHaveBeenCalledWith({ kind: 'timeout', method: 'spin', budgetMs: 200 }, 1);
    await vi.waitFor(() => {
      expect(managed.getState()).toBe('ready');
    }, 15_000);
    expect(managed.generation).toBe(2);
    expect(onRespawn).toHaveBeenCalledTimes(1);
    const [info] = onRespawn.mock.calls[0] as [EchoSchema['ready'], number];
    expect(info.instance).not.toBe(first.instance);
    await expect(managed.call('echo', 'after')).resolves.toBe('after');
  });

  it('an uncaught worker error triggers a respawn', async () => {
    const onCrash = vi.fn();
    const managed = start({ onCrash });
    const first = await managed.ready;
    await managed.call('crash', null);
    await vi.waitFor(() => {
      expect(onCrash).toHaveBeenCalledWith({ kind: 'error' }, 1);
    });
    await vi.waitFor(() => {
      expect(managed.getState()).toBe('ready');
    }, 15_000);
    expect(managed.readyInfo?.instance).not.toBe(first.instance);
  });

  it('a failing onInit surfaces as a Worker error and the next generation recovers', async () => {
    const managed = start({
      init: (generation) => ({ init: { greeting: `gen${String(generation)}`, failInit: generation === 1 } }),
    });
    const early = managed.call('echo', 'queued during the failed start');
    await expect(managed.ready).resolves.toMatchObject({ greeting: 'gen2' });
    await expect(early).resolves.toBe('queued during the failed start');
  });

  it('opens the circuit when every generation fails, and then fails fast', async () => {
    const managed = start({
      init: () => ({ init: { greeting: 'doomed', failInit: true } }),
      maxRespawns: 1,
    });
    await expect(managed.ready).rejects.toMatchObject({ code: 'degraded' });
    expect(managed.getState()).toBe('degraded');
    await expect(managed.call('echo', 1)).rejects.toMatchObject({ code: 'degraded' });
  });
});
