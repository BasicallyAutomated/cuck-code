/**
 * `worker run --rust-host <tool-host>` (A3.9, the Windows half): the sessions are served by the RUST host's worker
 * side instead of the in-process Node host, so on Windows every command of a lease with a request runs in its own
 * Job Object (memory and CPU for the whole job, killed as one tree; src-tauri/tool-host/src/enforce). This process
 * keeps what the Rust host has no transport for yet: the WebSocket to the hub and its device-key handshake
 * (./connection.ts). Frames cross the binary's stdio worker wire one line per event
 * (src-tauri/tool-host/src/worker/stdio.rs): `A` a socket attached, `X` it closed, `T<json>` a text frame,
 * `B<base64>` a binary one, both ways. The end of its input ends every session there.
 *
 * The Rust worker serves no sandboxes and announces no 1.3 frame, so a worker run this way reports neither.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { EnforcementReport } from '../../../tool-host/src/protocol/tools.ts';
import { formatVersion, TOOL_PROTOCOL_VERSION } from '../../../tool-host/src/protocol/version.ts';
import type { WorkerSocket } from '../../../tool-host/src/wire/worker-mux.ts';

export interface RustHostOptions {
  /** The `tool-host` binary. */
  readonly binary: string;
  /** The folders sessions may open in (the Rust worker checks them itself too). */
  readonly roots: readonly string[];
  readonly allowBypass: boolean;
  /** Where the Rust worker keeps its session journal (results held across a dropped connection). */
  readonly journal?: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Its diagnostics (stderr). */
  readonly log?: (line: string) => void;
}

/** What the Rust host says about itself for a folder (`hello`): the hub's self-report is built from it. */
export interface RustHello {
  readonly tools: readonly string[];
  readonly enforcement: EnforcementReport | null;
}

const LEVELS = new Set(['hard', 'weak', 'none']);
const isReport = (value: unknown): value is EnforcementReport =>
  typeof value === 'object' &&
  value !== null &&
  ['memory', 'cpu', 'pids', 'gpu'].every((key) => LEVELS.has(String((value as Record<string, unknown>)[key])));

const childEnv = (env: Readonly<Record<string, string | undefined>>): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) if (value !== undefined) out[name] = value;
  return out;
};

/** Asks the binary for its `hello` in `root` (plan mode, no prompts): its tools and its enforcement report. */
export function rustHello(options: RustHostOptions, root: string): Promise<RustHello> {
  return new Promise((resolve, reject) => {
    const child = spawn(options.binary, ['--root', root, '--mode', 'plan', '--no-prompt', '--no-pty'], {
      env: childEnv(options.env),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('the Rust host did not answer hello'));
    }, 15_000);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.stderr.resume();
    createInterface({ input: child.stdout }).once('line', (line) => {
      clearTimeout(timer);
      child.stdin.end();
      child.kill();
      try {
        const hello = JSON.parse(line) as { type?: unknown; tools?: unknown; enforcement?: unknown };
        if (hello.type !== 'hello' || !Array.isArray(hello.tools)) throw new Error(line.slice(0, 200));
        resolve({
          tools: hello.tools.filter((tool): tool is string => typeof tool === 'string'),
          enforcement: isReport(hello.enforcement) ? hello.enforcement : null,
        });
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
    const greeting = { type: 'hello', protocol: formatVersion(TOOL_PROTOCOL_VERSION), client: { name: 'cuck-worker' } };
    child.stdin.write(`${JSON.stringify(greeting)}\n`);
  });
}

/** The Rust worker side as a child process, relayed onto the hub's socket. */
export class RustHostRelay {
  readonly #child: ChildProcessWithoutNullStreams;
  /** The socket frames go to; null between connections (the Rust side holds results until the next `A`). */
  #current: WorkerSocket | null = null;
  /** Frames to the hub go out in the order the Rust side wrote them. */
  #sending: Promise<void> = Promise.resolve();
  /** Resolves with the exit code when the Rust worker ends (it must not end while this process serves). */
  readonly exited: Promise<number | null>;

  constructor(options: RustHostOptions) {
    const args = [
      '--worker-stdio',
      ...options.roots.flatMap((root) => ['--worker-root', root]),
      ...(options.journal === undefined ? [] : ['--worker-journal', options.journal]),
      ...(options.allowBypass ? ['--allow-bypass'] : []),
    ];
    this.#child = spawn(options.binary, args, {
      env: childEnv(options.env),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.exited = new Promise((resolve) => {
      this.#child.once('exit', (code) => {
        resolve(code);
      });
      this.#child.once('error', () => {
        resolve(null);
      });
    });
    createInterface({ input: this.#child.stderr }).on('line', (line) => options.log?.(line));
    createInterface({ input: this.#child.stdout }).on('line', (line) => {
      this.#fromRust(line);
    });
  }

  #write(line: string): void {
    if (!this.#child.stdin.writable) return;
    this.#child.stdin.write(`${line}\n`);
  }

  #fromRust(line: string): void {
    const socket = this.#current;
    if (socket === null) return;
    const tag = line.slice(0, 1);
    const body = line.slice(1);
    if (tag !== 'T' && tag !== 'B') return;
    this.#sending = this.#sending
      .then(() =>
        tag === 'T' ? socket.sendText(body) : socket.sendBinary(new Uint8Array(Buffer.from(body, 'base64'))),
      )
      // A frame for a socket that closed meanwhile: the Rust side sends what it holds again after the next `A`.
      .catch(() => undefined);
  }

  /** A new authenticated socket to the hub: the Rust side answers it with `resume`. */
  attach(socket: WorkerSocket): void {
    this.#current = socket;
    this.#write('A');
    socket.onText((frame) => {
      // JSON frames carry no raw newline; one that did could not cross a line-based pipe intact.
      if (this.#current === socket && !frame.includes('\n')) this.#write(`T${frame}`);
    });
    socket.onBinary((bytes) => {
      if (this.#current === socket) this.#write(`B${Buffer.from(bytes).toString('base64')}`);
    });
    socket.onClose(() => {
      // Only the socket in use: a replaced one closing must not detach its successor.
      if (this.#current !== socket) return;
      this.#current = null;
      this.#write('X');
    });
  }

  /** Ends every session (the end of the Rust side's input) and waits for it to exit. */
  async close(): Promise<void> {
    this.#current = null;
    this.#child.stdin.end();
    const timer = setTimeout(() => this.#child.kill(), 5_000);
    await this.exited;
    clearTimeout(timer);
  }
}
