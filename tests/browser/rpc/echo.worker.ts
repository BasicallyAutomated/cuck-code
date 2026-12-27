/**
 * Fixture worker for tests/browser/rpc/rpc.test.ts: a real module worker running the real RpcServer.
 */
import type { RpcPort } from '../../../src/workers/rpc/protocol.ts';
import { createRpcServer } from '../../../src/workers/rpc/server.ts';
import type { EchoSchema } from './echo.schema.ts';

const instance = Math.random().toString(36).slice(2);
let cancelled = 0;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        cancelled++;
        reject(signal.reason as Error);
      },
      { once: true },
    );
  });
}

// tests/browser is type-checked with the DOM lib, where `self` is a Window; at runtime this is the
// DedicatedWorkerGlobalScope, which satisfies RpcPort.
createRpcServer<EchoSchema>(globalThis as unknown as RpcPort, {
  name: 'echo-worker',
  onInit: (init) => {
    if (init.failInit) throw new Error('fixture: init failed on purpose');
    init.sidePort?.postMessage({ from: instance });
    return { instance, greeting: init.greeting };
  },
  handlers: {
    echo: (params) => params,
    slow: async (params, ctx) => {
      await sleep(params.ms, ctx.signal);
      return 'done' as const;
    },
    cancelledCount: () => cancelled,
    ticks: (params, ctx) => {
      for (let n = 1; n <= params.count; n++) ctx.emit('tick', { n });
      return params.count;
    },
    spin: (params) => {
      const until = performance.now() + params.ms;
      while (performance.now() < until) {
        // Deliberately blocking.
      }
      return 'spun';
    },
    progressing: async (params, ctx) => {
      for (let step = 0; step < params.steps; step++) {
        ctx.progress();
        await sleep(params.intervalMs, ctx.signal);
      }
      return params.steps;
    },
    crash: () => {
      setTimeout(() => {
        throw new Error('fixture: uncaught worker error');
      }, 0);
      return 'scheduled';
    },
    buffer: (params, ctx) => {
      const buffer = new ArrayBuffer(params.size);
      new Uint8Array(buffer).fill(7);
      ctx.transferResult([buffer]);
      return buffer;
    },
  },
});
