/**
 * The write lock's guard (2026-11-25: `publish_build`, then `placeCodeUpload`, froze the whole engine). SQLite has
 * ONE writer, and a write transaction holds it until it ends: every other write waits behind it. Reads never do (they
 * run on ./sqlite.ts's read connections, in WAL), so what this file guards is the writer:
 *
 *  - Same chain: every connection hand-out (and every request, ../http/routes.ts) runs inside an AsyncLocalStorage
 *    `Hold`, marked held while that chain's write transaction is open. A write on the ROOT handle (`app.db`, a
 *    service's `this.#db`) on a chain that holds the writer would wait for itself: refused AT ONCE with
 *    `HttpError('server', 'internal: this query would wait on its own transaction …')`, reported with its stack. A
 *    READ there is answered by a read connection, but it misses the chain's own uncommitted writes: reported
 *    (`stale-read`) so the call site passes the transaction instead. Work a transaction starts but does not await (a
 *    fire-and-forget that waits behind it on purpose) runs through `detached`.
 *  - Waiting: the writer is handed out first come, first served. A wait past `warnMs` (2 s) is reported (`slow-wait`);
 *    past `acquireTimeoutMs` (10 s) it fails with a clear message instead of waiting forever.
 *  - Holding: no file IO, network, model call, child process, sleep or await on another chain inside a write
 *    transaction. Each is stamped with when and where it began; one held past `warnMs` is reported at its end
 *    (`long-hold`, naming the request or tool and the stack where it began). In strict mode (`STRICT_DB_HOLDS`, on in
 *    the tests) it is rolled back and its commit throws, so the test that caused it fails. A read snapshot (`read`)
 *    has the same limit (`long-read`): a long one keeps the WAL from being checkpointed.
 */
import { AsyncLocalStorage, createHook, type AsyncHook } from 'node:async_hooks';
import { HttpError } from '../errors.ts';

/** How long a write waits for the writer before it fails (a pathological wait, never a normal queue). */
export const ACQUIRE_TIMEOUT_MS = 10_000;
/** A write transaction (or a read snapshot, or a wait for the writer) longer than this is reported. */
export const TX_WARN_MS = 2_000;

/** One call chain's claim on the writer: held while its write transaction is open. */
export interface Hold {
  held: boolean;
  /** `watchIo`: the first thing other than the database this chain started while it held the writer (type, stack). */
  io?: string | undefined;
  readonly parent: Hold | undefined;
  /** What the chain is (a request's endpoint, a tool's name): named in a report. */
  readonly label: string | undefined;
}

const holding = new AsyncLocalStorage<Hold>();

/** The current call chain's hold (or none). */
export function currentHold(): Hold | undefined {
  return holding.getStore();
}

/** Whether `hold` or a chain it runs inside holds the writer. */
export function chainHolds(hold: Hold | undefined): boolean {
  for (let at = hold; at !== undefined; at = at.parent) if (at.held) return true;
  return false;
}

/** Whether the current call chain holds the writer now (a write transaction of its own, or of a caller's). */
export function holdsConnection(): boolean {
  return chainHolds(holding.getStore());
}

/** The nearest label of the current chain (a request's endpoint, a tool's name). */
export function chainLabel(hold: Hold | undefined = holding.getStore()): string | undefined {
  for (let at = hold; at !== undefined; at = at.parent) if (at.label !== undefined) return at.label;
  return undefined;
}

/**
 * `watchIo`'s locator: while a chain holds the writer, the first async resource it creates that is not a promise (a
 * file request, a socket, a process, a timer) is noted on its hold, with the stack that made it, so a report of a
 * transaction held across the event loop names the very await. A test-only aid (the hook costs on every resource).
 */
let ioHook: AsyncHook | null = null;
// RANDOMBYTESREQUEST: randomUUID's cache refilling itself in the background (never awaited by the transaction).
const QUIET = new Set(['PROMISE', 'Microtask', 'TickObject', 'RANDOMBYTESREQUEST']);
export function trackIo(on: boolean): void {
  if (on && ioHook === null) {
    ioHook = createHook({
      init(_id, type) {
        if (QUIET.has(type)) return;
        for (let at = holding.getStore(); at !== undefined; at = at.parent) {
          if (!at.held) continue;
          if (at.io === undefined) {
            const limit = Error.stackTraceLimit;
            Error.stackTraceLimit = 30;
            at.io = `${type}${new Error('started here').stack?.replace(/^Error: started here/, '') ?? ''}`;
            Error.stackTraceLimit = limit;
          }
          return;
        }
      },
    }).enable();
  } else if (!on && ioHook !== null) {
    ioHook.disable();
    ioHook = null;
  }
}

/** Runs `fn` inside a new hold under the current one (`label` names the chain in a report). */
export function withHold<T>(fn: (hold: Hold) => T, label?: string): T {
  const hold: Hold = { held: false, parent: holding.getStore(), label };
  return holding.run(hold, () => fn(hold));
}

/** Runs `fn` with the current chain named `label` (a tool call's name) in any report its transactions make. */
export function labelled<T>(label: string, fn: () => T): T {
  return withHold(() => fn(), label);
}

/**
 * Runs `fn` as work of its own, off the calling chain: a write it makes waits its turn behind a transaction the
 * caller holds instead of being refused. Only for work the caller does NOT await (a message the realtime hub handles
 * once the posting transaction lets go, ../../features/realtime/hub.ts): awaiting it inside that transaction is the
 * self-wait again, caught then by the acquire timeout only.
 */
export function detached<T>(fn: () => T): T {
  return holding.exit(fn);
}

export type GuardKind =
  'self-wait' | 'timeout' | 'slow-wait' | 'long-hold' | 'long-read' | 'stale-read' | 'held-across-io';
export type GuardReport = (error: HttpError, kind: GuardKind) => void;

export interface GuardOptions {
  readonly acquireTimeoutMs?: number;
  /** Reports past this (and, strict, fails a transaction held past it): default TX_WARN_MS. */
  readonly warnMs?: number;
  /** Strict mode: a write transaction or read snapshot held past `warnMs` is rolled back and throws (tests). */
  readonly strict?: boolean;
  /** Reports every write transaction still open when the event loop next turns (the hang hunter): see `acrossIo`. */
  readonly watchIo?: boolean;
}

/** The guard's settings and its reporter, shared by the writer's lock and every connection of one database. */
export class ConnectionGuard {
  /** Where a refusal or a long hold is reported (the app's logger, ../app.ts); nothing until it is set. */
  report: GuardReport = () => undefined;
  strict: boolean;
  watchIo: boolean;
  readonly timeoutMs: number;
  readonly warnMs: number;

  constructor(options: GuardOptions = {}) {
    this.timeoutMs = options.acquireTimeoutMs ?? ACQUIRE_TIMEOUT_MS;
    this.warnMs = options.warnMs ?? TX_WARN_MS;
    this.strict = options.strict ?? false;
    this.watchIo = options.watchIo ?? false;
  }

  /**
   * A write transaction still open at the event loop's next turn (`watchIo`). Every query of this storage is
   * synchronous, so a transaction that only talks to the database ends within the microtasks of the turn it began
   * in; one still open at the next turn is awaiting something else (a file, a process, the network, a timer, another
   * chain) while it holds the writer: the rule's breach, however fast it was this time.
   */
  acrossIo(label: string | undefined, stack: string | undefined, io: string | undefined): void {
    const error = new HttpError(
      'server',
      `internal: a write transaction${label === undefined ? '' : ` of ${label}`} was held across a turn of the event ` +
        'loop (it awaited something other than the database: file IO, a process, the network, a timer or another ' +
        'chain)',
    );
    if (stack !== undefined) error.stack = `${error.stack ?? ''}\n  --- it began at ---\n${stack}`;
    if (io !== undefined) error.stack = `${error.stack ?? ''}\n  --- while it was held, it started ---\n${io}`;
    this.report(error, 'held-across-io');
  }

  /** The refusal of a write that would wait on its own chain's transaction (thrown by the caller). */
  selfWait(): HttpError {
    const error = new HttpError(
      'server',
      'internal: this query would wait on its own transaction (a write on the root database handle while a ' +
        'transaction on the same call chain holds the SQLite writer: pass the transaction instead)',
    );
    this.report(error, 'self-wait');
    return error;
  }

  /** A root-handle read on a chain holding the writer: answered, but it cannot see that chain's own writes. */
  staleRead(hold: Hold | undefined): void {
    const where = chainLabel(hold);
    this.report(
      new HttpError(
        'server',
        `internal: a read on the root database handle while a transaction on the same call chain` +
          `${where === undefined ? '' : ` (${where})`} holds the writer: it misses that transaction's own writes ` +
          '(pass the transaction instead)',
      ),
      'stale-read',
    );
  }

  /** A transaction (or snapshot) held `ms`: reported past `warnMs`; the error to throw in strict mode, or null. */
  held(
    ms: number,
    kind: 'long-hold' | 'long-read',
    label: string | undefined,
    stack: string | undefined,
  ): HttpError | null {
    if (ms <= this.warnMs) return null;
    const what = kind === 'long-hold' ? 'a write transaction' : 'a read snapshot';
    const error = new HttpError(
      'server',
      `internal: ${what}${label === undefined ? '' : ` of ${label}`} was held ${String(Math.round(ms))} ms ` +
        `(over ${String(this.warnMs)} ms): no file IO, network, model call, child process, sleep or wait on another ` +
        'chain inside one',
    );
    if (stack !== undefined) error.stack = `${error.stack ?? ''}\n  --- it began at ---\n${stack}`;
    this.report(error, kind);
    return this.strict ? error : null;
  }
}

/** The writer's lock: first come, first served; a wait is reported past `warnMs` and fails past the timeout. */
export class WriteLock {
  readonly #guard: ConnectionGuard;
  #busy = false;
  readonly #waiters: (() => void)[] = [];
  /** Called when the lock is released with no one waiting (the writer's idle checkpoint, ./sqlite.ts). */
  onIdle: () => void = () => undefined;

  constructor(guard: ConnectionGuard) {
    this.#guard = guard;
  }

  get busy(): boolean {
    return this.#busy;
  }

  lock(): Promise<void> {
    if (!this.#busy) {
      this.#busy = true;
      return Promise.resolve();
    }
    const guard = this.#guard;
    const label = chainLabel();
    return new Promise((resolve, reject) => {
      const waiter = (): void => {
        clearTimeout(timer);
        clearTimeout(warn);
        resolve();
      };
      const warn = setTimeout(() => {
        guard.report(
          new HttpError(
            'unavailable',
            `internal: ${label ?? 'a write'} has waited ${String(guard.warnMs)} ms for the SQLite writer; a ` +
              'transaction is holding it too long',
            { retryable: true },
          ),
          'slow-wait',
        );
      }, guard.warnMs);
      const timer = setTimeout(() => {
        const at = this.#waiters.indexOf(waiter);
        if (at >= 0) this.#waiters.splice(at, 1);
        clearTimeout(warn);
        const error = new HttpError(
          'unavailable',
          `internal: waited ${String(guard.timeoutMs / 1000)} s for the database connection; a transaction has held ` +
            `it too long (or waits on something that never comes)${label === undefined ? '' : ` (${label})`}`,
          { retryable: true },
        );
        guard.report(error, 'timeout');
        reject(error);
      }, guard.timeoutMs);
      this.#waiters.push(waiter);
    });
  }

  unlock(): void {
    const next = this.#waiters.shift();
    if (next !== undefined) {
      next();
      return;
    }
    this.#busy = false;
    this.onIdle();
  }
}
