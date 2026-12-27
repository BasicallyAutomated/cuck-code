/**
 * Giving the event loop a turn during long background work. The app's SQLite driver (`node:sqlite`) is synchronous:
 * awaiting one of its queries resolves on the microtask queue, so a job that runs query after query (or a long
 * computation between them) never lets a request, a socket or a timer in, however many `await`s it has. A job that
 * works through thousands of rows calls `yieldToEventLoop` between its steps (a batch, a file, a phase), and long
 * pure loops call a `yielder` every few milliseconds of work.
 *
 * Never call it inside a transaction: the transaction holds the one connection, so every request that queries would
 * wait for it anyway. Yield between transactions.
 */

/** Resolves on the next turn of the event loop (after pending I/O and timers have run). */
export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

/** A step a long loop calls on every item: it yields once every `everyMs` of work since its last turn. */
export type Yielder = () => Promise<void> | undefined;

/**
 * A yielder for a loop over many items: cheap when called per item (a clock read), yielding only once `everyMs` of
 * work has passed, so the loop holds the event loop about that long at most. Use as `await maybe()` inside the
 * loop (the `await` of `undefined` is a microtask, nothing more).
 */
export function yielder(everyMs = 20): Yielder {
  let since = performance.now();
  return () => {
    const now = performance.now();
    if (now - since < everyMs) return undefined;
    return yieldToEventLoop().then(() => {
      since = performance.now();
    });
  };
}

/**
 * A long pure computation written once as a generator that `yield`s at its checkpoints (each outer loop's item), run
 * to completion in one go: what a test or a small input calls (the same code as `runStepsYielding`, no copy).
 */
export function runSteps<T>(steps: Generator<void, T>): T {
  for (;;) {
    const next = steps.next();
    if (next.done === true) return next.value;
  }
}

/** The same computation, giving the event loop a turn whenever `everyMs` of work has passed (a background job). */
export async function runStepsYielding<T>(steps: Generator<void, T>, everyMs = 20): Promise<T> {
  const maybe = yielder(everyMs);
  for (;;) {
    const next = steps.next();
    if (next.done === true) return next.value;
    await maybe();
  }
}
