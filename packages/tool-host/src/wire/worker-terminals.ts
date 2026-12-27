/**
 * Protocol 1.3's terminals on a worker link (../protocol/worker-frames.ts › `tty.*`, A3.6): the hub's end
 * (`HubTerminals`, used by ./worker-hub.ts) and the worker's (`WorkerTerminals`, used by ./worker-side.ts). A terminal
 * is a shell in a worker session's place (its sandbox, or the machine inside a Direct lease's scope) whose output is
 * numbered by offset, so a dropped CONNECTION loses nothing and shows nothing twice:
 *
 *  - the worker keeps each terminal's output in a bounded log (`TerminalLogs`, ./terminal.ts) and the terminal itself
 *    outlives the socket: it is closed only by the hub's `tty.exit`, its session's end, or the shell ending;
 *  - after every (re)connect the hub sends `tty.open` again for each terminal it holds, with `from` = where the output
 *    it delivered ends; the worker replays from there (a `reset` first when its log no longer reaches back so far);
 *  - the hub delivers a chunk only where it continues what it delivered (an overlap is trimmed, a chunk from beyond
 *    its end waits for the replay), so a frame that crossed a reconnect twice is harmless.
 *
 * Keystrokes queued while the worker is offline go out in order on the next socket; one written to a socket that
 * died under it may be lost, as with any terminal over a dropped link (output is what the offsets protect).
 */
import { TTY_DATA_MAX, TTY_TERMINALS_MAX, type TtyOpenMessage } from '../protocol/worker-frames.ts';
import type { HostEvent } from '../protocol/tools.ts';
import type { WorkerSessionId } from '../protocol/worker.ts';
import { TerminalLogs, type TerminalServerFrame } from './terminal.ts';

/** Sends one frame on the session's lane (in order with the session's other frames). */
export type TtySend = (s: WorkerSessionId, id: string, frame: string) => void;

/** How long the hub waits for the worker's `tty.exit` after asking it to close a terminal. */
export const TTY_CLOSE_WAIT_MS = 5_000;

/** Splits `data` into pieces of at most TTY_DATA_MAX characters, never between the two halves of a surrogate pair. */
export function ttyPieces(data: string): string[] {
  const pieces: string[] = [];
  let at = 0;
  while (at < data.length) {
    let end = Math.min(data.length, at + TTY_DATA_MAX);
    const last = data.charCodeAt(end - 1);
    if (end < data.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
    pieces.push(data.slice(at, end));
    at = end;
  }
  return pieces;
}

// ── the hub's end ───────────────────────────────────────────────────────────────────────────────────────

/** A terminal as the hub holds it. */
export interface WorkerTerminal {
  readonly id: string;
  readonly s: WorkerSessionId;
  /** Where the output delivered so far ends (the next chunk starts here). */
  readonly offset: number;
  readonly ended: boolean;
  /** Resolves once the worker says the shell runs (its first `tty.output`); rejects with why it could not open. */
  readonly ready: Promise<void>;
  input(data: string): void;
  resize(cols: number, rows: number): void;
  /** Closes it; resolves with the shell's exit code when the worker reports one in time, else null. */
  close(): Promise<number | null>;
  /** Output in order, each chunk once (`reset`: the worker's log lost what came before; the screen may have a gap). */
  onOutput(listener: (data: string, reset: boolean) => void): void;
  /** The terminal ended: the shell's exit code, or why it could not open or was lost (`error`). Called once. */
  onExit(listener: (exitCode: number | null, error: string | null) => void): void;
}

interface HubTerminal {
  readonly s: WorkerSessionId;
  cols: number;
  rows: number;
  readonly cwd: string | undefined;
  /** Where the delivered output ends. */
  offset: number;
  readonly outputs: ((data: string, reset: boolean) => void)[];
  readonly exits: ((exitCode: number | null, error: string | null) => void)[];
  ended: boolean;
  readied: boolean;
  readonly ready: { resolve: () => void; reject: (error: Error) => void };
}

export class HubTerminals {
  readonly #open = new Map<string, HubTerminal>();
  #next = 0;

  get size(): number {
    return this.#open.size;
  }

  /** Opens terminal `t<n>` in session `s` (the caller checked that the peer announces `tty.open`). */
  open(
    s: WorkerSessionId,
    size: { readonly cols: number; readonly rows: number; readonly cwd?: string },
    send: TtySend,
  ): WorkerTerminal {
    this.#next += 1;
    const id = `t${String(this.#next)}`;
    let resolveReady: () => void = () => undefined;
    let rejectReady: (error: Error) => void = () => undefined;
    const ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    // Nobody may wait for it: an unhandled rejection must not follow a terminal that failed unobserved.
    ready.catch(() => undefined);
    const terminal: HubTerminal = {
      s,
      cols: size.cols,
      rows: size.rows,
      cwd: size.cwd,
      offset: 0,
      outputs: [],
      exits: [],
      ended: false,
      readied: false,
      ready: { resolve: resolveReady, reject: rejectReady },
    };
    this.#open.set(id, terminal);
    const order: TtyOpenMessage = {
      type: 'tty.open',
      s,
      id,
      cols: size.cols,
      rows: size.rows,
      ...(size.cwd === undefined ? {} : { cwd: size.cwd }),
    };
    send(s, id, JSON.stringify(order));
    return {
      id,
      s,
      get offset() {
        return terminal.offset;
      },
      get ended() {
        return terminal.ended;
      },
      ready,
      input: (data) => {
        if (terminal.ended) return;
        for (const piece of ttyPieces(data)) send(s, id, JSON.stringify({ type: 'tty.input', s, id, data: piece }));
      },
      resize: (cols, rows) => {
        if (terminal.ended) return;
        terminal.cols = cols;
        terminal.rows = rows;
        send(s, id, JSON.stringify({ type: 'tty.resize', s, id, cols, rows }));
      },
      close: () => {
        if (terminal.ended) return Promise.resolve(null);
        const exited = new Promise<number | null>((resolve) => {
          const timer = setTimeout(() => {
            this.#finish(id, terminal, null, 'the worker did not report the exit');
          }, TTY_CLOSE_WAIT_MS);
          (timer as { unref?: () => void }).unref?.();
          terminal.exits.push((exitCode) => {
            clearTimeout(timer);
            resolve(exitCode);
          });
        });
        send(s, id, JSON.stringify({ type: 'tty.exit', s, id }));
        return exited;
      },
      onOutput: (listener) => void terminal.outputs.push(listener),
      onExit: (listener) => void terminal.exits.push(listener),
    };
  }

  /** A `tty.output` or `tty.exit` from the worker (already checked); one for a terminal the hub forgot is dropped. */
  frame(message: {
    readonly type: 'tty.output' | 'tty.exit';
    readonly s: string;
    readonly id: string;
    readonly offset?: number;
    readonly data?: string;
    readonly reset?: true;
    readonly exitCode?: number | null;
    readonly error?: string;
  }): void {
    const terminal = this.#open.get(message.id);
    if (terminal?.s !== message.s || terminal.ended) return;
    if (message.type === 'tty.exit') {
      this.#finish(message.id, terminal, message.exitCode ?? null, message.error ?? null);
      return;
    }
    if (!terminal.readied) {
      terminal.readied = true;
      terminal.ready.resolve();
    }
    const offset = message.offset ?? 0;
    let data = message.data ?? '';
    let reset = false;
    if (message.reset === true) {
      // The worker's log no longer reaches back to where we are: what lies between is gone.
      if (offset > terminal.offset) {
        terminal.offset = offset;
        reset = true;
      }
    }
    if (offset > terminal.offset) return; // From beyond what we hold: the replay we asked for brings it in order.
    const end = offset + data.length;
    if (end <= terminal.offset) {
      if (reset) for (const listener of terminal.outputs) listener('', true);
      return; // Already delivered.
    }
    data = data.slice(terminal.offset - offset);
    terminal.offset = end;
    for (const listener of terminal.outputs) listener(data, reset);
  }

  /** After a (re)connect's `resume`: every terminal asks for its output from where it is (`tty.open` with `from`). */
  resume(send: TtySend): void {
    for (const [id, terminal] of this.#open) {
      const order: TtyOpenMessage = {
        type: 'tty.open',
        s: terminal.s,
        id,
        cols: terminal.cols,
        rows: terminal.rows,
        ...(terminal.cwd === undefined ? {} : { cwd: terminal.cwd }),
        from: terminal.offset,
      };
      send(terminal.s, id, JSON.stringify(order));
    }
  }

  /** Every terminal of session `s` ends (the session ended; the worker closes them with it). */
  dropSession(s: WorkerSessionId, why: string): void {
    for (const [id, terminal] of [...this.#open]) if (terminal.s === s) this.#finish(id, terminal, null, why);
  }

  /** Every terminal ends (the link closed for good). */
  dropAll(why: string): void {
    for (const [id, terminal] of [...this.#open]) this.#finish(id, terminal, null, why);
  }

  #finish(id: string, terminal: HubTerminal, exitCode: number | null, error: string | null): void {
    if (terminal.ended) return;
    terminal.ended = true;
    this.#open.delete(id);
    if (!terminal.readied) {
      terminal.readied = true;
      if (error === null) terminal.ready.resolve();
      else terminal.ready.reject(new Error(error));
    }
    for (const listener of terminal.exits) listener(exitCode, error);
  }
}

// ── the worker's end ────────────────────────────────────────────────────────────────────────────────────

/** What a worker's terminal handler answers for an open terminal. */
export interface TerminalProcess {
  /** The shell it runs (the status line; never sent to the hub). */
  readonly shell: string;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  /** Hangs the shell up; its exit follows through the handler's `exit`. */
  close(): void;
}

/** How a handler reports what the terminal does. */
export interface TerminalEvents {
  data(data: string): void;
  /** The shell ended (null: no exit code). Called at most once. */
  exit(exitCode: number | null): void;
}

/** Opens a terminal for a session; throw to refuse (the hub hears `tty.exit` with the reason). */
export type TerminalStart = (order: TtyOpenMessage, events: TerminalEvents) => Promise<TerminalProcess>;

interface WorkerTerminalEntry {
  readonly s: WorkerSessionId;
  readonly id: string;
  readonly key: string;
  process: TerminalProcess | null;
  /** Writes made before the process exists, in order. */
  readonly queued: string[];
  resize: { readonly cols: number; readonly rows: number } | null;
  closing: boolean;
  /** The hub's current view of it: unsubscribes the live frames (one per connection). */
  detach: (() => void) | null;
}

/** Characters a worker keeps per terminal for a resume (the hub's own log, server-side, keeps as many). */
export const WORKER_TERMINAL_LOG_CHARS = 256_000;

export class WorkerTerminals {
  readonly #send: TtySend;
  readonly #open = new Map<string, WorkerTerminalEntry>();
  readonly #events = new Set<(event: HostEvent) => void>();
  readonly #logs: TerminalLogs;

  constructor(send: TtySend, options: { readonly maxChars?: number } = {}) {
    this.#send = send;
    this.#logs = new TerminalLogs(
      {
        subscribe: (listener) => {
          this.#events.add(listener);
          return () => {
            this.#events.delete(listener);
          };
        },
      },
      { maxChars: options.maxChars ?? WORKER_TERMINAL_LOG_CHARS },
    );
  }

  get size(): number {
    return this.#open.size;
  }

  #emit(event: HostEvent): void {
    for (const listener of this.#events) listener(event);
  }

  /** Where terminal `id` of session `s` has printed up to (tests). */
  head(s: WorkerSessionId, id: string): number | null {
    return this.#logs.head(`${s}\u0000${id}`);
  }

  /** `tty.open`: a new terminal through `start`, or (with `from`) the hub catching up on one this worker runs. */
  open(order: TtyOpenMessage, start: TerminalStart | null, sessionOpen: boolean): void {
    const key = `${order.s}\u0000${order.id}`;
    const refuse = (error: string): void => {
      this.#send(order.s, order.id, JSON.stringify({ type: 'tty.exit', s: order.s, id: order.id, error }));
    };
    if (order.from !== undefined) {
      const entry = this.#open.get(key);
      if (entry !== undefined) {
        this.#follow(entry, order.from);
        return;
      }
      // Ended while the hub was away: its log still has the end (and the exit) for a few minutes.
      if (this.#logs.has(key)) {
        this.#logs.attach(key, order.from, (frame) => {
          this.#forward(order.s, order.id, frame);
        });
        return;
      }
      refuse('the terminal is gone (the worker restarted, or it ended long ago)');
      return;
    }
    if (this.#open.has(key) || this.#logs.has(key)) return; // A repeated open: the first one stands.
    if (start === null) {
      refuse('this worker runs no terminals');
      return;
    }
    if (!sessionOpen) {
      refuse('no such session');
      return;
    }
    if ([...this.#open.values()].filter((open) => open.s === order.s).length >= TTY_TERMINALS_MAX) {
      refuse(`at most ${String(TTY_TERMINALS_MAX)} terminals per session`);
      return;
    }
    const entry: WorkerTerminalEntry = {
      s: order.s,
      id: order.id,
      key,
      process: null,
      queued: [],
      resize: null,
      closing: false,
      detach: null,
    };
    this.#open.set(key, entry);
    this.#logs.track(key);
    this.#follow(entry, 0);
    const events: TerminalEvents = {
      data: (data) => {
        this.#emit({ kind: 'pty.output', ptyId: key, data });
      },
      exit: (exitCode) => {
        if (this.#open.get(key) === entry) this.#open.delete(key);
        this.#emit({ kind: 'pty.exit', ptyId: key, exitCode });
      },
    };
    void (async () => {
      try {
        const process = await start(order, events);
        entry.process = process;
        if (entry.closing) {
          process.close();
          return;
        }
        for (const data of entry.queued.splice(0)) process.write(data);
        if (entry.resize !== null) process.resize(entry.resize.cols, entry.resize.rows);
        // The shell runs: an empty output at where it is tells the hub so (its `ready`), even before a prompt.
        const offset = this.#logs.head(key) ?? 0;
        this.#send(
          order.s,
          order.id,
          JSON.stringify({ type: 'tty.output', s: order.s, id: order.id, offset, data: '' }),
        );
      } catch (error) {
        this.#open.delete(key);
        entry.detach?.();
        entry.detach = null;
        this.#emit({ kind: 'pty.exit', ptyId: key, exitCode: null });
        refuse(error instanceof Error ? error.message.slice(0, 300) || 'could not open' : 'could not open');
      }
    })();
  }

  /** `tty.input` from the hub, in order. */
  input(s: WorkerSessionId, id: string, data: string): void {
    const entry = this.#open.get(`${s}\u0000${id}`);
    if (entry === undefined || entry.closing) return;
    if (entry.process === null) entry.queued.push(data);
    else entry.process.write(data);
  }

  resize(s: WorkerSessionId, id: string, cols: number, rows: number): void {
    const entry = this.#open.get(`${s}\u0000${id}`);
    if (entry === undefined || entry.closing) return;
    if (entry.process === null) entry.resize = { cols, rows };
    else entry.process.resize(cols, rows);
  }

  /** `tty.exit` from the hub: the shell is hung up; its exit goes back as `tty.exit` with the code. */
  close(s: WorkerSessionId, id: string): void {
    const entry = this.#open.get(`${s}\u0000${id}`);
    if (entry === undefined || entry.closing) return;
    entry.closing = true;
    entry.process?.close();
  }

  /** The connection dropped: nothing more is sent until the hub's `tty.open` with `from` (the terminals keep running). */
  pause(): void {
    for (const entry of this.#open.values()) {
      entry.detach?.();
      entry.detach = null;
    }
  }

  /** Every terminal of session `s` (or every one) closes: the session ended, or the worker is stopping. */
  closeAll(s?: WorkerSessionId): void {
    for (const [key, entry] of [...this.#open]) {
      if (s !== undefined && entry.s !== s) continue;
      this.#open.delete(key);
      entry.detach?.();
      entry.detach = null;
      entry.closing = true;
      // Not made yet: the open closes it as soon as it is.
      entry.process?.close();
      // Its log ends here (and is let go after the logs' retention).
      this.#emit({ kind: 'pty.exit', ptyId: key, exitCode: null });
    }
  }

  /** Sends terminal `entry`'s output from `from` (replay, then live) on the current connection. */
  #follow(entry: WorkerTerminalEntry, from: number): void {
    entry.detach?.();
    entry.detach = this.#logs.attach(entry.key, from, (frame) => {
      this.#forward(entry.s, entry.id, frame);
    });
  }

  #forward(s: WorkerSessionId, id: string, frame: TerminalServerFrame): void {
    switch (frame.type) {
      case 'term.output': {
        let offset = frame.offset;
        for (const data of ttyPieces(frame.data)) {
          this.#send(s, id, JSON.stringify({ type: 'tty.output', s, id, offset, data }));
          offset += data.length;
        }
        return;
      }
      case 'term.reset':
        this.#send(s, id, JSON.stringify({ type: 'tty.output', s, id, offset: frame.offset, data: '', reset: true }));
        return;
      case 'term.exit': {
        const entry = this.#open.get(`${s}\u0000${id}`);
        if (entry !== undefined) entry.detach = null;
        this.#send(s, id, JSON.stringify({ type: 'tty.exit', s, id, exitCode: frame.exitCode, offset: frame.offset }));
        return;
      }
      case 'term.error':
        this.#send(s, id, JSON.stringify({ type: 'tty.exit', s, id, error: 'the terminal is gone' }));
        return;
    }
  }
}
