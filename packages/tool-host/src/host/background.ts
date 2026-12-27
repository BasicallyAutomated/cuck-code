/**
 * Background processes (protocol 1.2: `proc.spawn`, `proc.read`, `proc.kill`; and `proc.wait`). A process started here outlives the
 * call that started it: the host keeps its combined output in a ring of `maxOutputBytes`, addressed by BYTE OFFSET
 * from the process's first byte, so a reader that comes back (another turn, a reattached client) asks for exactly
 * what it has not seen and is told how much the ring dropped. The host runs it through the backend's own process
 * runner, so the tree kill is the backend's (a process group on POSIX, `taskkill /T` on Windows; a Job Object where
 * the Rust host has one): aborting the signal kills the command and everything it started.
 *
 * `proc.wait` blocks until the process exits, a line of its output matches, or its timeout: each entry tells its
 * waiters when output arrives and when it ends, so a wait wakes on the event itself and never looks again on a timer.
 */
import { ToolFailure } from '../protocol/errors.ts';
import {
  DEFAULT_PROC_WAIT_MS,
  MAX_PROC_WAIT_MS,
  type ProcKillInput,
  type ProcKillOutput,
  type ProcReadInput,
  type ProcReadOutput,
  type ProcSpawnOutput,
  type ProcState,
  type ProcWaitInput,
  type ProcWaitOutput,
} from '../protocol/tools.ts';
import type { HostProcesses } from './types.ts';

/** How many background processes one host keeps at once (running or finished and not yet forgotten). */
export const MAX_BACKGROUND_PROCESSES = 16;
/** How long `proc.kill` waits for the tree to be gone. */
const KILL_WAIT_MS = 6_000;

class OutputRing {
  readonly #capacity: number;
  #chunks: Uint8Array[] = [];
  #kept = 0;
  /** Bytes ever written. */
  #total = 0;

  constructor(capacity: number) {
    this.#capacity = capacity;
  }

  get total(): number {
    return this.#total;
  }

  /** Where the oldest kept byte is. */
  get start(): number {
    return this.#total - this.#kept;
  }

  write(chunk: Uint8Array): void {
    if (chunk.length === 0) return;
    this.#total += chunk.length;
    this.#chunks.push(chunk);
    this.#kept += chunk.length;
    while (this.#kept > this.#capacity) {
      const first = this.#chunks[0];
      if (first === undefined) break;
      const excess = this.#kept - this.#capacity;
      if (first.length <= excess) {
        this.#chunks.shift();
        this.#kept -= first.length;
      } else {
        this.#chunks[0] = first.subarray(excess);
        this.#kept -= excess;
      }
    }
  }

  /** The kept bytes from `offset` (clamped to what is kept), at most `limit`. */
  slice(offset: number, limit: number): { readonly start: number; readonly bytes: Uint8Array } {
    const start = Math.min(Math.max(offset, this.start), this.#total);
    const wanted = Math.min(limit, this.#total - start);
    const out = new Uint8Array(wanted);
    let position = this.start;
    let written = 0;
    for (const chunk of this.#chunks) {
      const end = position + chunk.length;
      if (end > start && written < wanted) {
        const from = Math.max(0, start - position);
        const part = chunk.subarray(from, from + (wanted - written));
        out.set(part, written);
        written += part.length;
      }
      position = end;
    }
    return { start, bytes: out };
  }
}

interface Entry {
  readonly procId: string;
  readonly label: string;
  readonly ring: OutputRing;
  readonly controller: AbortController;
  finished: Promise<void>;
  state: ProcState;
  exitCode: number | null;
  killRequested: boolean;
  /** Told on every chunk of output and once when the process ends (`proc.wait`). */
  readonly waiters: Set<() => void>;
}

export interface BackgroundOptions {
  readonly processes: HostProcesses;
  readonly maxOutputBytes: number;
  readonly maxReadBytes: number;
  readonly now: () => number;
  readonly newId: () => string;
}

export interface BackgroundSpawn {
  readonly command: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly label: string;
}

/** Waits for `work`, but no longer than `ms`; the timer never outlives the wait. */
async function waitUpTo(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      work,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** UTF-8 continuation bytes are 10xxxxxx. */
const isContinuation = (byte: number): boolean => (byte & 0xc0) === 0x80;

/** How much of a line `proc.wait` keeps when it matches (and how long an unfinished line may grow before it is cut). */
const MAX_LINE_CHARS = 1_000;
const MAX_PARTIAL_BYTES = 64 * 1024;
const TAIL_CHARS = 2_000;

/** The last lines of the output, about `TAIL_CHARS` of them. */
function tailOf(ring: OutputRing): string {
  const { bytes } = ring.slice(Math.max(0, ring.total - TAIL_CHARS * 2), TAIL_CHARS * 2);
  return new TextDecoder().decode(bytes).slice(-TAIL_CHARS);
}

/**
 * Reads a ring line by line from an offset, testing each line on a pattern. It only goes forward: each scan reads
 * from the start of the line it has not finished, so a line split over two chunks is tested whole.
 */
class LineScanner {
  readonly #ring: OutputRing;
  readonly #pattern: RegExp | null;
  /** Where the first line not yet tested whole starts. */
  #lineStart: number;

  constructor(ring: OutputRing, offset: number, pattern: RegExp | null) {
    this.#ring = ring;
    this.#pattern = pattern;
    this.#lineStart = offset;
  }

  /** The first matching line from where it got to (the unfinished last line too), and the offset just past it. */
  scan(): { line: string; next: number } | null {
    const pattern = this.#pattern;
    if (pattern === null) return null;
    const ring = this.#ring;
    const { start, bytes } = ring.slice(
      this.#lineStart,
      Math.max(0, ring.total - Math.max(this.#lineStart, ring.start)),
    );
    this.#lineStart = start;
    let from = 0;
    for (let at = bytes.indexOf(0x0a); at !== -1; at = bytes.indexOf(0x0a, from)) {
      const line = new TextDecoder().decode(bytes.subarray(from, at)).replace(/\r$/, '');
      from = at + 1;
      this.#lineStart = start + from;
      if (pattern.test(line)) return { line: line.slice(0, MAX_LINE_CHARS), next: this.#lineStart };
    }
    // The unfinished line: tested as it stands (a prompt that ends without a newline), and kept to be read again.
    const rest = bytes.subarray(from);
    if (rest.length > MAX_PARTIAL_BYTES) this.#lineStart += rest.length - MAX_PARTIAL_BYTES;
    if (rest.length === 0) return null;
    const line = new TextDecoder().decode(rest.subarray(Math.max(0, rest.length - MAX_PARTIAL_BYTES)));
    if (pattern.test(line)) return { line: line.slice(0, MAX_LINE_CHARS), next: start + bytes.length };
    return null;
  }
}

export class BackgroundProcesses {
  readonly #options: BackgroundOptions;
  readonly #entries = new Map<string, Entry>();

  constructor(options: BackgroundOptions) {
    this.#options = options;
  }

  spawn(spec: BackgroundSpawn): ProcSpawnOutput {
    if (this.#entries.size >= MAX_BACKGROUND_PROCESSES) {
      // Forget the oldest finished one before refusing.
      for (const [id, entry] of this.#entries) {
        if (entry.state !== 'running') {
          this.#entries.delete(id);
          break;
        }
      }
    }
    if (this.#entries.size >= MAX_BACKGROUND_PROCESSES)
      throw new ToolFailure('too_large', 'too many background processes; kill one first', {
        limit: MAX_BACKGROUND_PROCESSES,
      });
    const procId = `proc-${this.#options.newId()}`;
    const controller = new AbortController();
    const ring = new OutputRing(this.#options.maxOutputBytes);
    const entry: Entry = {
      procId,
      label: spec.label,
      ring,
      controller,
      state: 'running',
      exitCode: null,
      killRequested: false,
      finished: Promise.resolve(),
      waiters: new Set(),
    };
    const startedAt = this.#options.now();
    entry.finished = this.#options.processes
      .run({
        command: spec.command,
        cwd: spec.cwd,
        env: spec.env,
        signal: controller.signal,
        onOutput: (_stream, chunk) => {
          ring.write(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : new Uint8Array(chunk));
          for (const wake of entry.waiters) wake();
        },
      })
      .then(
        (exit) => {
          entry.exitCode = entry.killRequested ? null : exit.exitCode;
          entry.state = entry.killRequested ? 'killed' : 'exited';
        },
        (error: unknown) => {
          ring.write(new TextEncoder().encode(`\n[host: the process could not run: ${String(error)}]\n`));
          entry.state = 'exited';
          entry.exitCode = null;
        },
      )
      .finally(() => {
        for (const wake of entry.waiters) wake();
      });
    this.#entries.set(procId, entry);
    return { procId, pid: null, startedAt };
  }

  read(input: ProcReadInput): ProcReadOutput {
    const entry = this.#get(input.procId);
    const limit = Math.min(input.limit ?? this.#options.maxReadBytes, this.#options.maxReadBytes);
    const asked = input.offset ?? 0;
    const { start, bytes } = entry.ring.slice(asked, limit);
    let from = 0;
    let to = bytes.length;
    // Never cut a character in two: skip a continuation run at the front (only when the ring dropped its lead byte),
    // and hold back an unfinished sequence at the back while the process still runs (its rest arrives next read).
    if (start > asked) while (from < to && isContinuation(bytes[from] ?? 0)) from += 1;
    if (to > from && entry.state === 'running') {
      let back = to - 1;
      let seen = 0;
      while (back > from && isContinuation(bytes[back] ?? 0) && seen < 3) {
        back -= 1;
        seen += 1;
      }
      const lead = bytes[back] ?? 0;
      const need = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
      if (need > 1 && to - back < need) to = back;
    }
    const dataStart = start + from;
    return {
      procId: entry.procId,
      data: new TextDecoder().decode(bytes.subarray(from, to)),
      offset: dataStart,
      nextOffset: start + to,
      dropped: Math.max(0, dataStart - asked),
      state: entry.state,
      exitCode: entry.exitCode,
    };
  }

  async kill(input: ProcKillInput): Promise<ProcKillOutput> {
    const entry = this.#get(input.procId);
    if (input.tree === false)
      throw new ToolFailure('unsupported', 'this host kills the whole process tree; tree: false is not available');
    if (entry.state === 'running') {
      entry.killRequested = true;
      entry.controller.abort();
      await waitUpTo(entry.finished, KILL_WAIT_MS);
    }
    if (entry.state === 'running')
      throw new ToolFailure('io_error', 'the process did not stop within the grace period', { procId: entry.procId });
    return { procId: entry.procId, state: entry.state, exitCode: entry.exitCode };
  }

  /**
   * Waits for the process to end, a line of its output (from `input.offset`) to match `input.until`, or the timeout,
   * whichever comes first. Woken by the entry's own output and exit; `signal` (the call's cancel) ends it early.
   */
  wait(input: ProcWaitInput, signal: AbortSignal): Promise<ProcWaitOutput> {
    const entry = this.#get(input.procId);
    let pattern: RegExp | null = null;
    if (input.until !== undefined) {
      try {
        pattern = new RegExp(input.until, 'u');
      } catch {
        throw new ToolFailure('invalid_input', 'until: not a valid regular expression', { path: 'input.until' });
      }
    }
    const timeoutMs = Math.min(input.timeoutMs ?? DEFAULT_PROC_WAIT_MS, MAX_PROC_WAIT_MS);
    const started = this.#options.now();
    const lines = new LineScanner(entry.ring, input.offset ?? 0, pattern);
    return new Promise<ProcWaitOutput>((resolve, reject) => {
      // `answer` is defined below; the timer only fires later, once it is.
      const timer = setTimeout(() => {
        answer('timeout', null);
      }, timeoutMs);
      const done = (): void => {
        entry.waiters.delete(check);
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
      };
      const answer = (reason: ProcWaitOutput['reason'], matched: { line: string; next: number } | null): void => {
        done();
        resolve({
          procId: entry.procId,
          reason,
          state: entry.state,
          exitCode: entry.exitCode,
          matched: matched?.line ?? null,
          nextOffset: matched?.next ?? entry.ring.total,
          tail: tailOf(entry.ring),
          waitedMs: Math.max(0, this.#options.now() - started),
        });
      };
      function onAbort(): void {
        done();
        reject(signal.reason instanceof Error ? signal.reason : new Error('cancelled'));
      }
      function check(): void {
        const ended = entry.state !== 'running';
        const hit = lines.scan();
        if (hit !== null) answer('matched', hit);
        else if (ended) answer('exited', null);
      }
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      entry.waiters.add(check);
      check();
    });
  }

  /** Stops everything (the host is going away). */
  async dispose(): Promise<void> {
    const pending: Promise<void>[] = [];
    for (const entry of this.#entries.values()) {
      if (entry.state === 'running') {
        entry.killRequested = true;
        entry.controller.abort();
        pending.push(entry.finished);
      }
    }
    await waitUpTo(Promise.all(pending), KILL_WAIT_MS);
    this.#entries.clear();
  }

  #get(procId: string): Entry {
    const entry = this.#entries.get(procId);
    if (!entry) throw new ToolFailure('not_found', 'no such background process');
    return entry;
  }
}
