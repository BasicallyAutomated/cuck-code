/**
 * Terminal output with offsets, so a dropped connection resumes where it left off (A1.12).
 *
 * A host's `pty.output` events are fire-and-forget: a client that drops and comes back has lost whatever the shell
 * printed meanwhile, and one that "catches up" by replaying everything would show some of it twice. Here each
 * terminal has a LOG (`TerminalLogs`): every chunk gets the offset of its first character (UTF-16 code units since
 * the terminal opened, so `offset + data.length` is where the next chunk starts), the log keeps the last
 * `maxChars`, and a client attaches with the offset it has already applied:
 *
 *  - `fromOffset` inside the log: the chunks after it are replayed, then live output continues. Replay and the
 *    live subscription are installed in the same turn of the event loop, so nothing is lost or repeated between
 *    them;
 *  - `fromOffset` before the log's start (it was pruned, or the client is new and wants everything): `reset` at
 *    the log's start, then the replay: the client clears its screen state and applies the log;
 *  - `fromOffset` after the log's end (the host restarted): `reset` at the end;
 *  - `null`: live output only, from now.
 *
 * Offsets are always chunk boundaries (a client only ever holds the end of a chunk it received), so a replay never
 * splits a chunk; `ResumableTerminal` additionally trims any overlap it is sent, so a duplicate frame is harmless.
 *
 * The log outlives connections: it listens to the host, not to a channel. Environment-neutral (a worker, Node, a
 * browser). The wire frames are `TerminalClientFrame` and `TerminalServerFrame`; the app's WebSocket carries them
 * as one JSON text frame each.
 */
import type { HostEvent } from '../protocol/tools.ts';
import type { FrameChannel } from './channel.ts';

export type TerminalClientFrame =
  | { readonly type: 'term.attach'; readonly ptyId: string; readonly fromOffset: number | null }
  | { readonly type: 'term.detach'; readonly ptyId: string };

export type TerminalServerFrame =
  /** `data` starts at `offset`; the next chunk starts at `offset + data.length`. */
  | { readonly type: 'term.output'; readonly ptyId: string; readonly offset: number; readonly data: string }
  /** The shell ended; `offset` is where the output ended. */
  | {
      readonly type: 'term.exit';
      readonly ptyId: string;
      readonly offset: number;
      readonly exitCode: number | null;
    }
  /** What came before `offset` is gone: clear the screen state, then apply what follows (starting at `offset`). */
  | { readonly type: 'term.reset'; readonly ptyId: string; readonly offset: number }
  | { readonly type: 'term.error'; readonly ptyId: string; readonly code: 'not_found' | 'bad_request' };

export interface TerminalEventSource {
  subscribe(listener: (event: HostEvent) => void): () => void;
}

export interface TerminalLogOptions {
  /** Characters kept per terminal (default 1,000,000). A chunk is dropped whole, oldest first. */
  readonly maxChars?: number;
  /** How long an ended terminal's log stays attachable, in ms (default 5 minutes). */
  readonly exitedRetentionMs?: number;
  readonly now?: () => number;
  /** Schedules the cleanup of an exited log (default `setTimeout`; tests inject their own). */
  readonly later?: (run: () => void, ms: number) => void;
}

interface Chunk {
  readonly offset: number;
  readonly data: string;
}

interface Log {
  chunks: Chunk[];
  /** Offset of the first kept character. */
  base: number;
  /** Offset after the last character. */
  head: number;
  kept: number;
  exit: { readonly exitCode: number | null } | null;
  readonly listeners: Set<(frame: TerminalServerFrame) => void>;
}

export const DEFAULT_TERMINAL_LOG_CHARS = 1_000_000;

export class TerminalLogs {
  readonly #logs = new Map<string, Log>();
  readonly #maxChars: number;
  readonly #retentionMs: number;
  readonly #later: (run: () => void, ms: number) => void;
  readonly #off: () => void;

  constructor(source: TerminalEventSource, options: TerminalLogOptions = {}) {
    this.#maxChars = options.maxChars ?? DEFAULT_TERMINAL_LOG_CHARS;
    this.#retentionMs = options.exitedRetentionMs ?? 5 * 60_000;
    this.#later =
      options.later ??
      ((run, ms) => {
        const timer = setTimeout(run, ms);
        // Never keep a process alive for a log nobody will read.
        (timer as { unref?: () => void }).unref?.();
      });
    this.#off = source.subscribe((event) => {
      this.#onEvent(event);
    });
  }

  /** Stops listening to the host and forgets every log. */
  dispose(): void {
    this.#off();
    this.#logs.clear();
  }

  /**
   * Starts the log of a terminal the caller just opened (`pty.open` answered its id), so a client that attaches
   * before the shell has printed anything still finds it. Idempotent. Only ids the caller knows are tracked: an
   * attach for an id nobody opened answers `term.error` and creates nothing.
   */
  track(ptyId: string): void {
    this.#log(ptyId);
  }

  /** Terminals with a log (open, or ended and still retained). */
  has(ptyId: string): boolean {
    return this.#logs.has(ptyId);
  }

  /** Where a terminal's output ends now (null: no such log). */
  head(ptyId: string): number | null {
    return this.#logs.get(ptyId)?.head ?? null;
  }

  #log(ptyId: string): Log {
    let log = this.#logs.get(ptyId);
    if (!log) {
      log = { chunks: [], base: 0, head: 0, kept: 0, exit: null, listeners: new Set() };
      this.#logs.set(ptyId, log);
    }
    return log;
  }

  #onEvent(event: HostEvent): void {
    if (event.kind === 'pty.output') {
      if (event.data === '') return;
      const log = this.#log(event.ptyId);
      if (log.exit) return;
      const chunk: Chunk = { offset: log.head, data: event.data };
      log.chunks.push(chunk);
      log.head += chunk.data.length;
      log.kept += chunk.data.length;
      // Drop whole chunks from the front while over the cap (always keep the newest).
      while (log.kept > this.#maxChars && log.chunks.length > 1) {
        const dropped = log.chunks.shift();
        if (!dropped) break;
        log.kept -= dropped.data.length;
        log.base = log.chunks[0]?.offset ?? log.head;
      }
      for (const listener of log.listeners)
        listener({ type: 'term.output', ptyId: event.ptyId, offset: chunk.offset, data: chunk.data });
      return;
    }
    const log = this.#log(event.ptyId);
    if (log.exit) return;
    log.exit = { exitCode: event.exitCode };
    for (const listener of log.listeners)
      listener({ type: 'term.exit', ptyId: event.ptyId, offset: log.head, exitCode: event.exitCode });
    this.#later(() => {
      if (this.#logs.get(event.ptyId) === log) this.#logs.delete(event.ptyId);
    }, this.#retentionMs);
  }

  /**
   * Attaches: replays what the client is missing through `send`, then sends live frames until the returned
   * function is called. An unknown terminal answers `term.error` and returns a no-op.
   */
  attach(ptyId: string, fromOffset: number | null, send: (frame: TerminalServerFrame) => void): () => void {
    const log = this.#logs.get(ptyId);
    if (!log) {
      send({ type: 'term.error', ptyId, code: 'not_found' });
      return () => undefined;
    }
    if (fromOffset !== null) {
      let from = fromOffset;
      if (from < log.base) {
        send({ type: 'term.reset', ptyId, offset: log.base });
        from = log.base;
      } else if (from > log.head) {
        send({ type: 'term.reset', ptyId, offset: log.head });
        from = log.head;
      }
      for (const chunk of log.chunks) {
        if (chunk.offset < from) {
          // Offsets are chunk boundaries; a client that holds a mid-chunk offset gets the rest of that chunk.
          const end = chunk.offset + chunk.data.length;
          if (end > from)
            send({ type: 'term.output', ptyId, offset: from, data: chunk.data.slice(from - chunk.offset) });
          continue;
        }
        send({ type: 'term.output', ptyId, offset: chunk.offset, data: chunk.data });
      }
      if (log.exit) {
        send({ type: 'term.exit', ptyId, offset: log.head, exitCode: log.exit.exitCode });
        return () => undefined;
      }
    } else if (log.exit) {
      send({ type: 'term.exit', ptyId, offset: log.head, exitCode: log.exit.exitCode });
      return () => undefined;
    }
    log.listeners.add(send);
    return () => {
      log.listeners.delete(send);
    };
  }
}

/** Serves the terminal frames of one connection: `term.attach` / `term.detach` in, `TerminalServerFrame`s out. */
export function serveTerminals(logs: TerminalLogs, channel: FrameChannel): void {
  const attached = new Map<string, () => void>();
  const send = (frame: TerminalServerFrame): void => {
    channel.send(JSON.stringify(frame));
  };
  const detach = (ptyId: string): void => {
    attached.get(ptyId)?.();
    attached.delete(ptyId);
  };
  channel.onFrame((text) => {
    const frame = parseTerminalClientFrame(text);
    if (!frame) return;
    if (frame.type === 'term.detach') {
      detach(frame.ptyId);
      return;
    }
    // Re-attaching replaces the old attachment: the new one decides what the client still needs.
    detach(frame.ptyId);
    attached.set(frame.ptyId, logs.attach(frame.ptyId, frame.fromOffset, send));
  });
  channel.onClose(() => {
    for (const ptyId of [...attached.keys()]) detach(ptyId);
  });
}

export function parseTerminalClientFrame(text: string): TerminalClientFrame | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const frame = value as Record<string, unknown>;
  const ptyId = frame['ptyId'];
  if (typeof ptyId !== 'string' || ptyId === '' || ptyId.length > 200) return null;
  if (frame['type'] === 'term.detach') return { type: 'term.detach', ptyId };
  if (frame['type'] !== 'term.attach') return null;
  const from = frame['fromOffset'];
  if (from === null) return { type: 'term.attach', ptyId, fromOffset: null };
  if (typeof from === 'number' && Number.isSafeInteger(from) && from >= 0) {
    return { type: 'term.attach', ptyId, fromOffset: from };
  }
  return null;
}

export function parseTerminalServerFrame(text: string): TerminalServerFrame | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const frame = value as Record<string, unknown>;
  const ptyId = frame['ptyId'];
  const offset = frame['offset'];
  if (typeof ptyId !== 'string') return null;
  const validOffset = typeof offset === 'number' && Number.isSafeInteger(offset) && offset >= 0;
  switch (frame['type']) {
    case 'term.output':
      return validOffset && typeof frame['data'] === 'string'
        ? { type: 'term.output', ptyId, offset, data: frame['data'] }
        : null;
    case 'term.exit': {
      const exitCode = frame['exitCode'];
      return validOffset && (exitCode === null || typeof exitCode === 'number')
        ? { type: 'term.exit', ptyId, offset, exitCode }
        : null;
    }
    case 'term.reset':
      return validOffset ? { type: 'term.reset', ptyId, offset } : null;
    case 'term.error':
      return frame['code'] === 'not_found' || frame['code'] === 'bad_request'
        ? { type: 'term.error', ptyId, code: frame['code'] }
        : null;
    default:
      return null;
  }
}

export interface ResumableTerminalOptions {
  readonly ptyId: string;
  /** Opens a new connection (a WebSocket); called again after every drop. */
  readonly connect: () => FrameChannel;
  /** Output, each character exactly once and in order. */
  readonly onData: (data: string) => void;
  /** The shell ended. */
  readonly onExit?: (exitCode: number | null) => void;
  /** Earlier output is gone: clear what is shown; what follows starts at `offset`. */
  readonly onReset?: (offset: number) => void;
  /** The terminal does not exist (any more). */
  readonly onGone?: () => void;
  /** Connection state, for a "reconnecting" hint. */
  readonly onState?: (state: 'open' | 'reconnecting' | 'closed') => void;
  /** Where to start: an offset the caller kept (a page reload), `null` = from now (default: everything held). */
  readonly fromOffset?: number | null;
  /** Wait before reconnecting attempt `n` (1-based), in ms. Default: 250 ms doubling to 5 s. */
  readonly backoffMs?: (attempt: number) => number;
  readonly schedule?: (run: () => void, ms: number) => () => void;
}

/**
 * The client half: attaches to a terminal and keeps it attached across drops. It remembers the offset of the last
 * character it applied and resumes from there, so the consumer sees every character once, in order.
 */
export class ResumableTerminal {
  readonly #options: ResumableTerminalOptions;
  #next: number;
  #channel: FrameChannel | null = null;
  #attempt = 0;
  #closed = false;
  #ended = false;
  #cancelRetry: (() => void) | null = null;
  /** Set when the first attach asked for "from now": the first frame fixes the starting offset. */
  #unanchored: boolean;

  constructor(options: ResumableTerminalOptions) {
    this.#options = options;
    const from = options.fromOffset === undefined ? 0 : options.fromOffset;
    this.#unanchored = from === null;
    this.#next = from ?? 0;
    this.#open();
  }

  /** Offset after the last character applied (keep it to resume after a reload). */
  get offset(): number {
    return this.#next;
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#cancelRetry?.();
    const channel = this.#channel;
    this.#channel = null;
    if (channel) {
      channel.send(JSON.stringify({ type: 'term.detach', ptyId: this.#options.ptyId } satisfies TerminalClientFrame));
      channel.close();
    }
    this.#options.onState?.('closed');
  }

  #open(): void {
    if (this.#closed) return;
    const channel = this.#options.connect();
    this.#channel = channel;
    let opened = false;
    const attach = (): void => {
      if (opened) return;
      opened = true;
      this.#attempt = 0;
      this.#options.onState?.('open');
      // `null` only on the very first attach of an unanchored terminal; afterwards the offset is known.
      const fromOffset = this.#unanchored ? null : this.#next;
      channel.send(
        JSON.stringify({ type: 'term.attach', ptyId: this.#options.ptyId, fromOffset } satisfies TerminalClientFrame),
      );
    };
    channel.onFrame((text) => {
      if (this.#channel !== channel) return;
      const frame = parseTerminalServerFrame(text);
      if (frame?.ptyId !== this.#options.ptyId) return;
      this.#apply(frame, channel);
    });
    channel.onClose(() => {
      if (this.#channel !== channel) return;
      this.#channel = null;
      if (this.#closed || this.#ended) return;
      this.#options.onState?.('reconnecting');
      this.#attempt += 1;
      const wait = (this.#options.backoffMs ?? defaultBackoff)(this.#attempt);
      const schedule = this.#options.schedule ?? defaultSchedule;
      this.#cancelRetry = schedule(() => {
        this.#cancelRetry = null;
        this.#open();
      }, wait);
    });
    // Channels are open when handed over (a WebSocket adapter queues sends until it is): attach at once.
    attach();
  }

  #apply(frame: TerminalServerFrame, channel: FrameChannel): void {
    switch (frame.type) {
      case 'term.reset':
        this.#unanchored = false;
        this.#next = frame.offset;
        this.#options.onReset?.(frame.offset);
        return;
      case 'term.output': {
        if (this.#unanchored) {
          this.#unanchored = false;
          this.#next = frame.offset;
        }
        const end = frame.offset + frame.data.length;
        if (end <= this.#next) return; // a repeat: already applied
        if (frame.offset > this.#next) {
          // A gap: ask again from what we hold rather than apply out of order.
          channel.send(
            JSON.stringify({
              type: 'term.attach',
              ptyId: this.#options.ptyId,
              fromOffset: this.#next,
            } satisfies TerminalClientFrame),
          );
          return;
        }
        const fresh = frame.offset < this.#next ? frame.data.slice(this.#next - frame.offset) : frame.data;
        this.#next = end;
        this.#options.onData(fresh);
        return;
      }
      case 'term.exit':
        this.#unanchored = false;
        this.#ended = true;
        this.#options.onExit?.(frame.exitCode);
        return;
      case 'term.error':
        this.#ended = true;
        this.#options.onGone?.();
        return;
    }
  }
}

function defaultBackoff(attempt: number): number {
  return Math.min(5_000, 250 * 2 ** Math.max(0, attempt - 1));
}

function defaultSchedule(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms);
  return () => {
    clearTimeout(timer);
  };
}
