/**
 * The crew's concurrency cap (§ Subagents you can see: "4 of 6 allowed"): at most `limit` subagents of one session
 * run at once, the rest wait in line, first come first served. A subagent that waits on its own subagents gives its
 * place back while it waits and is first in line to get it back, so a chain nested deeper than the cap never
 * deadlocks (each level waits on the one below, which needs a place to run).
 *
 * `limit: null` is no cap: every request is let in at once.
 */

export interface SlotQueue {
  /** Waits for a place; resolves when the holder may run. Rejects with the signal's reason if it aborts first. */
  acquire(holder: string, signal: AbortSignal, options?: { readonly front?: boolean }): Promise<void>;
  /** Gives a place back (a holder that has none is ignored). */
  release(holder: string): void;
  /** Where a waiting holder stands (1 = next), or null when it is not waiting. */
  position(holder: string): number | null;
  readonly limit: number | null;
  /** How many hold a place now. */
  running(): number;
  /** The most that ever held a place at once (what the concurrency proof reads). */
  peak(): number;
}

interface Waiter {
  readonly holder: string;
  readonly resolve: () => void;
}

export function createSlotQueue(limit: number | null): SlotQueue {
  if (limit !== null && (!Number.isInteger(limit) || limit < 1)) {
    throw new RangeError(`a crew's limit is a positive whole number or null, not ${String(limit)}`);
  }
  const holders = new Set<string>();
  const waiting: Waiter[] = [];
  let peak = 0;

  const grant = (holder: string): void => {
    holders.add(holder);
    peak = Math.max(peak, holders.size);
  };

  const drain = (): void => {
    while (waiting.length > 0 && (limit === null || holders.size < limit)) {
      const next = waiting.shift();
      if (next === undefined) return;
      grant(next.holder);
      next.resolve();
    }
  };

  return {
    limit,
    acquire(holder, signal, options) {
      if (holders.has(holder)) return Promise.resolve();
      if (signal.aborted) return Promise.reject(reasonOf(signal));
      if (waiting.length === 0 && (limit === null || holders.size < limit)) {
        grant(holder);
        return Promise.resolve();
      }
      return new Promise<void>((resolve, reject) => {
        const waiter: Waiter = {
          holder,
          resolve: () => {
            signal.removeEventListener('abort', onAbort);
            resolve();
          },
        };
        const onAbort = (): void => {
          const index = waiting.indexOf(waiter);
          if (index >= 0) waiting.splice(index, 1);
          reject(reasonOf(signal));
        };
        signal.addEventListener('abort', onAbort, { once: true });
        if (options?.front === true) waiting.unshift(waiter);
        else waiting.push(waiter);
      });
    },
    release(holder) {
      if (!holders.delete(holder)) return;
      drain();
    },
    position(holder) {
      const index = waiting.findIndex((waiter) => waiter.holder === holder);
      return index < 0 ? null : index + 1;
    },
    running: () => holders.size,
    peak: () => peak,
  };
}

function reasonOf(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('aborted');
}
