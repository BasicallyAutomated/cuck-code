/**
 * Abortable timing primitives for the backends (environment-neutral: worker and jsdom).
 */
import { abortedFailure } from '../errors.ts';

/** Resolves after `ms` (on a microtask when `ms` ≤ 0); rejects with an aborted failure on abort. */
export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortedFailure());
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(abortedFailure());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Never settles unless aborted (the `loading` variant: a request that stays pending). */
export function pendUntilAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) {
      reject(abortedFailure());
      return;
    }
    signal.addEventListener(
      'abort',
      () => {
        reject(abortedFailure());
      },
      { once: true },
    );
  });
}

/** A signal that aborts when any input does (AbortSignal.any without depending on it), plus its unlink. */
export function linkSignals(...signals: readonly AbortSignal[]): {
  readonly signal: AbortSignal;
  readonly unlink: () => void;
} {
  const controller = new AbortController();
  const abort = (): void => {
    controller.abort();
  };
  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort();
      break;
    }
    signal.addEventListener('abort', abort, { once: true });
  }
  return {
    signal: controller.signal,
    unlink: () => {
      for (const signal of signals) signal.removeEventListener('abort', abort);
    },
  };
}
