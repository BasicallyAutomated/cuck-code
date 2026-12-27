/**
 * markdown.worker, started when it is first needed (P10): the app used to spawn it at boot, so every cold load
 * fetched, parsed and compiled the parser bundle while the first page was still drawing, on a page that might render
 * no markdown at all. This stands in for the Worker: what the managed worker posts (its `hello`) waits here, and the
 * real worker starts on the first real call (a render, a stream) or once the main thread is idle, whichever comes
 * first. Listeners and messages reach it in order; terminating before it started starts nothing.
 */
import { onIdle } from '../../lib/schedule.ts';
import type { WorkerLike } from '../../workers/rpc/managed.ts';

type Listener = (event: never) => void;
type Pending = readonly [message: unknown, transfer: Transferable[] | undefined];

/** The longest the worker waits for an idle main thread after the app asked for it. */
export const IDLE_START_MS = 3_000;

export interface DeferredWorker {
  readonly worker: WorkerLike;
  /** Starts the real worker now (the first real call). */
  readonly wake: () => void;
}

export function deferredWorker(create: () => WorkerLike): DeferredWorker {
  let real: WorkerLike | null = null;
  let terminated = false;
  const queue: Pending[] = [];
  const listeners: [type: string, listener: Listener, add: boolean][] = [];
  let cancelIdle: (() => void) | null = null;

  const start = (): WorkerLike | null => {
    if (real !== null || terminated) return real;
    cancelIdle?.();
    cancelIdle = null;
    const worker = create();
    real = worker;
    const target = worker as unknown as {
      addEventListener(type: string, listener: Listener): void;
      removeEventListener(type: string, listener: Listener): void;
    };
    for (const [type, listener, add] of listeners) {
      if (add) target.addEventListener(type, listener);
      else target.removeEventListener(type, listener);
    }
    listeners.length = 0;
    for (const [message, transfer] of queue) worker.postMessage(message, transfer);
    queue.length = 0;
    return worker;
  };

  const stand = {
    postMessage(message: unknown, transfer?: Transferable[]): void {
      if (terminated) return;
      if (real !== null) {
        real.postMessage(message, transfer);
        return;
      }
      queue.push([message, transfer]);
      // The handshake waits for an idle moment, or for `wake` (a real call).
      if (queue.length === 1)
        cancelIdle = onIdle(
          () => {
            start();
          },
          { timeoutMs: IDLE_START_MS },
        );
    },
    addEventListener(type: string, listener: Listener): void {
      if (real !== null) (real as unknown as typeof stand).addEventListener(type, listener);
      else listeners.push([type, listener, true]);
    },
    removeEventListener(type: string, listener: Listener): void {
      if (real !== null) (real as unknown as typeof stand).removeEventListener(type, listener);
      else listeners.push([type, listener, false]);
    },
    terminate(): void {
      terminated = true;
      cancelIdle?.();
      real?.terminate();
    },
  };
  return {
    worker: stand,
    wake: () => {
      start();
    },
  };
}
