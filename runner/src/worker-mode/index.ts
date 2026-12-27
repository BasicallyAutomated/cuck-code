/**
 * The runner on a worker (A3.6): the same Runner (one fixed template, its own containers only, idle stop, the
 * watchdog), driven in process by `cuck worker` instead of dialling the hub. The worker's sandbox sessions name a
 * project FOLDER; this maps it back to the runner's layout (`<projectRoot>/server/<id>`, `org/<owner>/<id>`,
 * `person/<owner>/<id>`) and refuses anything else, so a session can never mount a folder the runner would not.
 *
 * Nothing here knows the tool host: `cuck worker` builds the session's host over `ensure`/`exec`
 * (packages/cli/src/worker/sandbox.ts), which keeps this folder free of imports outside runner/.
 */
import path from 'node:path';
import { detectCapabilities } from '../capabilities.ts';
import { loadConfig, type RunnerConfig } from '../config.ts';
import { socketEngine, type EngineClient } from '../engine.ts';
import { resolveRoot } from '../paths.ts';
import { Runner, type RunnerEvent } from '../runner.ts';
import type { PtyStream, RunnerStream } from '../terminals.ts';
import { RequestError } from '../strict.ts';
import type { ProjectRef } from '../vocabulary.ts';

/** The owner segment for server-wide projects (their folder has none). */
export const SERVER_OWNER = '00000000-0000-0000-0000-000000000000';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The project a folder under the runner's root is, or a refusal (the folder is not in the runner's layout). */
export function projectFor(realRoot: string, folder: string): ProjectRef {
  const relative = path.relative(realRoot, folder);
  const parts = relative.split(path.sep);
  const refuse = (): never => {
    throw new RequestError('refused', 'The folder is not a project folder under this runner’s root.');
  };
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) refuse();
  const ids = parts.slice(1);
  if (!ids.every((part) => UUID.test(part))) refuse();
  if (parts[0] === 'server' && ids.length === 1)
    return { scope: 'server', ownerId: SERVER_OWNER, projectId: ids[0] ?? '' };
  if (parts[0] === 'org' && ids.length === 2) return { scope: 'org', ownerId: ids[0] ?? '', projectId: ids[1] ?? '' };
  if (parts[0] === 'person' && ids.length === 2)
    return { scope: 'personal', ownerId: ids[0] ?? '', projectId: ids[1] ?? '' };
  return refuse();
}

export interface WorkerExecResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
}

/** A lease's request, as the worker received it (protocol 1.2 `session.open.limits`). */
export interface LeaseRequest {
  readonly memoryBytes: number;
  readonly cores: number;
  readonly pids?: number;
}

/**
 * The profile a lease's sandbox uses (A3.9): the largest configured profile whose memory, cpus and pids all fit
 * inside the request, so the container's hard caps never let it use more than the hub reserved for it. Null when
 * none fits (the session is refused, never run in a bigger container). Ties go to the name first in order.
 */
export function largestProfileWithin(
  profiles: Readonly<Record<string, { readonly memoryBytes: number; readonly cpus: number; readonly pids: number }>>,
  request: LeaseRequest,
): string | null {
  let best: { name: string; memoryBytes: number; cpus: number } | null = null;
  for (const [name, profile] of Object.entries(profiles).sort(([a], [b]) => a.localeCompare(b))) {
    if (profile.memoryBytes > request.memoryBytes || profile.cpus > request.cores) continue;
    if (request.pids !== undefined && profile.pids > request.pids) continue;
    if (
      best === null ||
      profile.memoryBytes > best.memoryBytes ||
      (profile.memoryBytes === best.memoryBytes && profile.cpus > best.cpus)
    )
      best = { name, memoryBytes: profile.memoryBytes, cpus: profile.cpus };
  }
  return best?.name ?? null;
}

/** What a worker's sandbox session needs of the runner. */
export interface WorkerSandboxes {
  readonly realRoot: string;
  /** The profile a lease's request gets (`largestProfileWithin`); null when none fits. */
  profileWithin(request: LeaseRequest): string | null;
  /** The folder's sandbox, created or started (the lease labels it), in `profile` (default: the runner's); its id. */
  ensure(folder: string, lease: string, profile?: string): Promise<string>;
  exec(sandboxId: string, argv: readonly string[], cwd: string, timeoutSeconds: number): Promise<WorkerExecResult>;
  /**
   * A forward to `port` on the sandbox's own loopback (A2c.4: a game server on a worker, through the runner's bridge,
   * ../preview/forward.ts; the sandbox keeps network none). Absent: this runner opens none.
   */
  openPort?(sandboxId: string, port: number, events: WorkerPortEvents): Promise<WorkerPortConnection>;
  /**
   * A terminal in the sandbox (A3.6): an interactive shell on a TTY exec as the sandbox user, in `cwd` (a path under
   * `/work`), its output and exit through `events` (../terminals.ts). Absent: this runner opens none.
   */
  openTerminal?(
    sandboxId: string,
    size: { readonly cwd: string; readonly cols: number; readonly rows: number },
    events: WorkerTerminalEvents,
  ): Promise<WorkerTerminalHandle>;
  close(): void;
}

/** What a worker terminal reports: its output, then one exit (null: no exit code). */
export interface WorkerTerminalEvents {
  data(data: string): void;
  exit(exitCode: number | null): void;
}

export interface WorkerTerminalHandle {
  readonly shell: string;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  /** Hangs the shell up; the exit follows through `events.exit`. */
  close(): void;
}

/** A terminal's frames that arrived before its open returned (the attach's first bytes), at most this many characters. */
const EARLY_PTY_CHARS = 64 * 1024;

/** What a worker forward reports: the port's bytes, then one end (null: closed; else why it failed). */
export interface WorkerPortEvents {
  data(bytes: Uint8Array): void;
  end(error: string | null): void;
}

export interface WorkerPortConnection {
  /** Resolves once the engine took the bytes (at most the bridge's MAX_PORT_WRITE). */
  write(bytes: Uint8Array): Promise<void>;
  close(): void;
}

export interface WorkerRunnerOptions {
  readonly config: RunnerConfig;
  readonly engine: EngineClient;
  readonly realRoot: string;
  /** The profile every worker sandbox uses (default: the first one configured). */
  readonly profile?: string;
  readonly onEvent?: (event: RunnerEvent) => void;
}

/** The runner as a worker drives it. */
export class WorkerRunner implements WorkerSandboxes {
  readonly realRoot: string;
  readonly runner: Runner;
  readonly #profile: string;
  /** Open forwards' listeners, by the runner's connection id. */
  readonly #ports = new Map<string, WorkerPortEvents>();
  /** Open terminals' listeners, by the runner's terminal id. */
  readonly #terminals = new Map<string, WorkerTerminalEvents>();
  /**
   * Terminal frames for an id not registered yet: the engine's attach can hand over its first bytes while the open is
   * still returning (../engine.ts › ttySession flushes what it holds when the listener is added), so they wait here.
   */
  readonly #early = new Map<string, PtyStream[]>();

  constructor(options: WorkerRunnerOptions, capabilities = detectCapabilities({}, {})) {
    const profile = options.profile ?? Object.keys(options.config.profiles)[0];
    if (profile === undefined || options.config.profiles[profile] === undefined)
      throw new Error('The runner configuration has no such profile.');
    this.#profile = profile;
    this.realRoot = options.realRoot;
    this.runner = new Runner(options.config, {
      engine: options.engine,
      capabilities,
      realRoot: options.realRoot,
      emit: options.onEvent ?? (() => undefined),
      emitStream: (frame) => {
        this.#stream(frame);
      },
    });
  }

  #stream(frame: RunnerStream): void {
    if (frame.kind === 'pty.data' || frame.kind === 'pty.exit') {
      this.#ptyFrame(frame);
      return;
    }
    const listener = this.#ports.get(frame.connId);
    if (listener === undefined) return;
    if (frame.kind === 'port.data') {
      listener.data(new Uint8Array(Buffer.from(frame.data, 'base64')));
      return;
    }
    this.#ports.delete(frame.connId);
    listener.end(frame.error);
  }

  #ptyFrame(frame: PtyStream): void {
    const listener = this.#terminals.get(frame.ptyId);
    if (listener === undefined) {
      const early = this.#early.get(frame.ptyId) ?? [];
      const held = early.reduce((sum, item) => sum + (item.kind === 'pty.data' ? item.data.length : 0), 0);
      if (frame.kind === 'pty.exit' || held < EARLY_PTY_CHARS) early.push(frame);
      this.#early.set(frame.ptyId, early);
      return;
    }
    if (frame.kind === 'pty.data') listener.data(frame.data);
    else {
      this.#terminals.delete(frame.ptyId);
      listener.exit(frame.exitCode);
    }
  }

  async openTerminal(
    sandboxId: string,
    size: { readonly cwd: string; readonly cols: number; readonly rows: number },
    events: WorkerTerminalEvents,
  ): Promise<WorkerTerminalHandle> {
    const { ptyId, shell } = await this.runner.terminals.open(sandboxId, size.cwd, size.cols, size.rows);
    this.#terminals.set(ptyId, events);
    for (const frame of this.#early.get(ptyId) ?? []) this.#ptyFrame(frame);
    this.#early.delete(ptyId);
    // Measured on the disposable VM (Docker 20.10, 2026-11-17): the exec's `ConsoleSize` is not applied, so the shell
    // starts at 0 × 0 (`stty size` said "0 0"); a resize once it runs gives it the size it was opened with.
    await this.runner.terminals.resize(ptyId, size.cols, size.rows).catch(() => undefined);
    // Keys and resizes in the order they were sent: a resize is an engine call, so a key typed right after it would
    // otherwise reach the shell first (measured on the disposable VM: `stty size` answered the old size).
    let order: Promise<void> = Promise.resolve();
    const next = (step: () => Promise<void> | void): void => {
      order = order.then(step).catch(() => undefined);
    };
    return {
      shell,
      write: (data) => {
        next(() => {
          this.runner.terminals.input(ptyId, data);
        });
      },
      resize: (cols, rows) => {
        next(() => this.runner.terminals.resize(ptyId, cols, rows));
      },
      close: () => {
        next(async () => {
          await this.runner.terminals.close(ptyId);
        });
      },
    };
  }

  async openPort(sandboxId: string, port: number, events: WorkerPortEvents): Promise<WorkerPortConnection> {
    // The forward's frames are emitted from I/O callbacks, so none arrives before this continuation registers it.
    const { connId } = await this.runner.ports.open(sandboxId, port);
    this.#ports.set(connId, events);
    return {
      write: (bytes) => this.runner.ports.write(connId, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)),
      close: () => {
        this.#ports.delete(connId);
        try {
          this.runner.ports.close(connId);
        } catch {
          // Already gone (its port.end came first).
        }
      },
    };
  }

  /** A worker's runner from its configuration file (the engine socket it names, its project root). */
  static async start(configFile: string, onEvent?: (event: RunnerEvent) => void): Promise<WorkerRunner> {
    const config = loadConfig(configFile);
    const engine = socketEngine(config.socketPath);
    const capabilities = detectCapabilities(await engine.info(), await engine.version());
    const realRoot = await resolveRoot(config.projectRoot);
    const runner = new WorkerRunner(
      { config, engine, realRoot, ...(onEvent === undefined ? {} : { onEvent }) },
      capabilities,
    );
    runner.runner.start();
    return runner;
  }

  profileWithin(request: LeaseRequest): string | null {
    return largestProfileWithin(this.runner.config.profiles, request);
  }

  async ensure(folder: string, lease: string, profile?: string): Promise<string> {
    const view = await this.runner.ensureSandbox(projectFor(this.realRoot, folder), profile ?? this.#profile, lease);
    return view.sandboxId;
  }

  exec(sandboxId: string, argv: readonly string[], cwd: string, timeoutSeconds: number): Promise<WorkerExecResult> {
    return this.runner.exec(sandboxId, argv, cwd, timeoutSeconds);
  }

  close(): void {
    this.runner.stopTimers();
  }
}
