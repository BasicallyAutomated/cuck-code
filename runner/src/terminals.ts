/**
 * Terminals inside a sandbox (the code module's terminals, A1.13): an interactive shell on a TTY exec, attached
 * through the engine (./engine.ts › openTty). The hub names a sandbox and a size, never a shell, a user or an
 * environment: the runner picks the sandbox's own shell (bash when the image has it, else sh), runs it as the sandbox
 * user with a fixed environment, and streams what it prints back as `pty.data` frames, then one `pty.exit`.
 *
 * The engine has no API to kill one exec, so the shell writes its pid into the sandbox's own /tmp first and a close
 * hangs it up (SIGHUP, as a terminal closing does) before detaching. A sandbox that stops (idle, killed for memory)
 * ends its terminals: the attach closes and the exit frame follows.
 */
import { randomUUID } from 'node:crypto';
import type { ContainerInspect, EngineClient, TtySession } from './engine.ts';
import type { PortStream } from './preview/forward.ts';
import { RequestError } from './strict.ts';

/** A terminal's output and exit. */
export type PtyStream =
  | { readonly kind: 'pty.data'; readonly ptyId: string; readonly data: string }
  | { readonly kind: 'pty.exit'; readonly ptyId: string; readonly exitCode: number | null };

/** What the runner streams to the hub besides its request answers: terminals, and preview port forwards. */
export type RunnerStream = PtyStream | PortStream;

export interface TerminalDeps {
  readonly engine: EngineClient;
  /** The runner's own-container check (label AND name prefix); throws `not_found` otherwise. */
  readonly owned: (sandboxId: string) => Promise<ContainerInspect>;
  /** Marks the sandbox active (a terminal in use keeps it from the idle stop). */
  readonly touch: (containerId: string) => void;
  readonly user: string;
  readonly emit: (frame: PtyStream) => void;
}

interface Open {
  readonly containerId: string;
  readonly session: TtySession;
  readonly ended: Promise<void>;
}

/** The fixed environment of a terminal (the container's own PATH and HOME come from the template). */
const TTY_ENV = ['TERM=xterm-256color', 'LANG=C.UTF-8', 'HOME=/tmp'] as const;
const CLOSE_WAIT_MS = 2_000;

const pidFile = (ptyId: string) => `/tmp/.cc-pty-${ptyId}`;

export class RunnerTerminals {
  readonly #deps: TerminalDeps;
  readonly #open = new Map<string, Open>();

  constructor(deps: TerminalDeps) {
    this.#deps = deps;
  }

  async open(
    sandboxId: string,
    cwd: string,
    cols: number,
    rows: number,
  ): Promise<{ readonly ptyId: string; readonly shell: string }> {
    const target = await this.#deps.owned(sandboxId);
    if (!target.State.Running) throw new RequestError('refused', 'The sandbox is stopped; ensure it first.');
    this.#deps.touch(target.Id);
    const shell = await this.#shellOf(target.Id);
    const ptyId = randomUUID();
    // `$1` and `$2` are the runner's own values (a UUID and a path from `command -v`), never the hub's.
    const argv = ['/bin/sh', '-c', 'printf %s "$$" > "$1"; exec "$2" -i', 'sh', pidFile(ptyId), shell];
    const session = await this.#deps.engine.openTty(target.Id, {
      argv,
      cwd,
      user: this.#deps.user,
      env: [...TTY_ENV],
      cols,
      rows,
    });
    let resolveEnded: () => void = () => undefined;
    const ended = new Promise<void>((resolve) => {
      resolveEnded = resolve;
    });
    this.#open.set(ptyId, { containerId: target.Id, session, ended });
    session.onData((data) => {
      this.#deps.touch(target.Id);
      this.#deps.emit({ kind: 'pty.data', ptyId, data });
    });
    session.onEnd(() => {
      this.#open.delete(ptyId);
      void this.#deps.engine
        .execState(session.execId)
        .catch(() => ({ running: false, exitCode: null }))
        .then((state) => {
          this.#deps.emit({ kind: 'pty.exit', ptyId, exitCode: state.exitCode });
          resolveEnded();
        });
    });
    return { ptyId, shell };
  }

  input(ptyId: string, data: string): void {
    const open = this.#get(ptyId);
    this.#deps.touch(open.containerId);
    open.session.write(data);
  }

  async resize(ptyId: string, cols: number, rows: number): Promise<void> {
    const open = this.#get(ptyId);
    await this.#deps.engine.resizeTty(open.session.execId, cols, rows);
  }

  /** Hangs the shell up and detaches; answers its exit code (null when it did not report one in time). */
  async close(ptyId: string): Promise<{ readonly exitCode: number | null }> {
    const open = this.#get(ptyId);
    try {
      await this.#deps.engine.exec(
        open.containerId,
        {
          argv: ['/bin/sh', '-c', 'kill -HUP "$(cat "$1")" 2>/dev/null; rm -f "$1"', 'sh', pidFile(ptyId)],
          cwd: '/work',
          user: this.#deps.user,
        },
        { signal: AbortSignal.timeout(CLOSE_WAIT_MS), maxOutputBytes: 1024 },
      );
    } catch {
      // The sandbox is gone or busy: detaching below still ends the terminal for the hub.
    }
    const timer = new Promise<void>((resolve) => setTimeout(resolve, CLOSE_WAIT_MS));
    await Promise.race([open.ended, timer]);
    open.session.end();
    await Promise.race([open.ended, new Promise<void>((resolve) => setTimeout(resolve, 200))]);
    const state = await this.#deps.engine
      .execState(open.session.execId)
      .catch(() => ({ running: false, exitCode: null }));
    return { exitCode: state.exitCode };
  }

  /** Terminals still open (tests). */
  get size(): number {
    return this.#open.size;
  }

  #get(ptyId: string): Open {
    const open = this.#open.get(ptyId);
    // Only a terminal this runner opened, and still open.
    if (open === undefined) throw new RequestError('not_found', 'No such terminal on this runner.');
    return open;
  }

  async #shellOf(containerId: string): Promise<string> {
    const found = await this.#deps.engine.exec(
      containerId,
      { argv: ['/bin/sh', '-c', 'command -v bash || command -v sh'], cwd: '/work', user: this.#deps.user },
      { signal: AbortSignal.timeout(10_000), maxOutputBytes: 1024 },
    );
    const shell = found.stdout.trim().split('\n')[0] ?? '';
    return /^\/[A-Za-z0-9/._-]+$/.test(shell) ? shell : '/bin/sh';
  }
}
