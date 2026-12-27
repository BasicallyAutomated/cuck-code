/**
 * The worker's journal of calls (A0.4 § Recommendation › Resume): every call the worker takes is written down BEFORE
 * it runs, marked done when its result is ready, and dropped when the hub acknowledges the result. After the socket
 * drops, the journal is the `resume` list; after the worker PROCESS restarts, whatever it still holds was running (or
 * finished with a result now lost) and is reported as `lost`, which the hub answers as `internal: host restarted` —
 * `fs.write`, `fs.edit` and `cmd.run` are not idempotent, so nothing is ever run twice. A call the journal never
 * recorded never reached this worker, so the hub may send it again.
 *
 * The journal also remembers the open sessions, so a restarted worker can tell the hub they are gone. The durable
 * implementation (append-only JSON lines, fsync'd) is the CLI's (packages/cli/src/worker/journal.ts); this file holds
 * the interface, the in-memory one (tests; a restart is a new worker over the same journal), and a socket pair.
 */
import type { ResumeEntry, SessionOpenMessage, WorkerSessionId } from '../protocol/worker.ts';
import type { WorkerSocket } from './worker-mux.ts';

export interface JournalState {
  /** Calls not yet acknowledged, in the order they were taken. */
  readonly entries: readonly ResumeEntry[];
  /** Sessions open when the journal was last written. */
  readonly sessions: readonly SessionOpenMessage[];
}

export interface WorkerJournal {
  /** What the journal holds now (on start: what the previous worker process left). */
  load(): Promise<JournalState>;
  /** A call arrived; resolves once it is durable (the call runs only after). */
  take(s: WorkerSessionId, id: string): Promise<void>;
  /** Its result is ready (held until acknowledged). */
  done(s: WorkerSessionId, id: string): Promise<void>;
  /** The hub holds the result. */
  ack(s: WorkerSessionId, id: string): Promise<void>;
  /** A process restart: every entry still held becomes `lost` (its result, if any, is gone with the process). */
  markLost(): Promise<void>;
  openSession(open: SessionOpenMessage): Promise<void>;
  /** A session ended: it and every call it still held are forgotten (nobody waits for them any more). */
  closeSession(s: WorkerSessionId): Promise<void>;
}

const key = (s: string, id: string): string => `${s}\u0000${id}`;

/** A journal in memory (it survives a "restart" when the same object is handed to the next worker). */
export function memoryJournal(): WorkerJournal & { readonly takes: number } {
  const entries = new Map<string, ResumeEntry>();
  const sessions = new Map<string, SessionOpenMessage>();
  let takes = 0;
  return {
    get takes() {
      return takes;
    },
    load: () => Promise.resolve({ entries: [...entries.values()], sessions: [...sessions.values()] }),
    take(s, id) {
      takes += 1;
      entries.set(key(s, id), { s, id, state: 'running' });
      return Promise.resolve();
    },
    done(s, id) {
      if (entries.has(key(s, id))) entries.set(key(s, id), { s, id, state: 'done' });
      return Promise.resolve();
    },
    ack(s, id) {
      entries.delete(key(s, id));
      return Promise.resolve();
    },
    markLost() {
      for (const [k, entry] of entries) entries.set(k, { ...entry, state: 'lost' });
      return Promise.resolve();
    },
    openSession(open) {
      sessions.set(open.s, open);
      return Promise.resolve();
    },
    closeSession(s) {
      sessions.delete(s);
      for (const [k, entry] of entries) if (entry.s === s) entries.delete(k);
      return Promise.resolve();
    },
  };
}

export interface SocketPairOptions {
  /**
   * Simulated link speed in bytes per millisecond (each direction is one ordered link: a frame occupies it for its
   * size / speed, the way a real socket does). Absent: frames are delivered on the next microtask.
   */
  readonly bytesPerMs?: number;
}

/** Two connected in-memory worker sockets (tests). `sever()` kills both ends, like a dropped connection. */
export function workerSocketPair(
  options: SocketPairOptions = {},
): readonly [WorkerSocket, WorkerSocket] & { readonly sever: () => void; readonly frameSizes: number[][] } {
  interface Side {
    texts: ((frame: string) => void)[];
    binaries: ((bytes: Uint8Array) => void)[];
    closes: (() => void)[];
    /** When this side's outgoing link is next free. */
    busyUntil: number;
    sizes: number[];
  }
  const make = (): Side => ({ texts: [], binaries: [], closes: [], busyUntil: 0, sizes: [] });
  const a = make();
  const b = make();
  let closed = false;
  const sever = (): void => {
    if (closed) return;
    closed = true;
    queueMicrotask(() => {
      for (const listener of [...a.closes, ...b.closes]) listener();
    });
  };
  const deliver = (self: Side, size: number, run: () => void): Promise<void> => {
    if (closed) return Promise.reject(new Error('socket closed'));
    self.sizes.push(size);
    const speed = options.bytesPerMs;
    if (speed === undefined) {
      queueMicrotask(() => {
        if (!closed) run();
      });
      return Promise.resolve();
    }
    const start = Math.max(performance.now(), self.busyUntil);
    self.busyUntil = start + size / speed;
    return new Promise((resolve, reject) => {
      setTimeout(
        () => {
          if (closed) {
            reject(new Error('socket closed'));
            return;
          }
          run();
          resolve();
        },
        Math.max(0, self.busyUntil - performance.now()),
      );
    });
  };
  const side = (self: Side, other: Side): WorkerSocket => ({
    sendText: (frame) =>
      deliver(self, new TextEncoder().encode(frame).length, () => {
        for (const listener of other.texts) listener(frame);
      }),
    sendBinary: (bytes) =>
      deliver(self, bytes.length, () => {
        for (const listener of other.binaries) listener(bytes);
      }),
    onText: (listener) => void self.texts.push(listener),
    onBinary: (listener) => void self.binaries.push(listener),
    onClose: (listener) => void self.closes.push(listener),
    close: sever,
  });
  const pair = [side(a, b), side(b, a)] as const;
  return Object.assign(pair, { sever, frameSizes: [a.sizes, b.sizes] });
}
