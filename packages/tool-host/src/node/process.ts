/**
 * Commands on Node: bash (or `/bin/sh` without it) `-c` (POSIX, ./shell.ts) or `cmd.exe /d /s /c` (Windows) in its own process group, so a cancel,
 * a timeout or the output limit kills the whole tree (SIGTERM, then SIGKILL after a grace period; `taskkill /T /F`
 * on Windows). stdin is written and closed (or closed at once), so a command never waits for a terminal.
 */
import { spawn } from 'node:child_process';
import type { HostProcesses, ProcessExit, ProcessSpec } from '../host/types.ts';
import type { Enforcer } from './enforce/index.ts';
import { LongLivedProcesses, type LongLivedOptions } from './enforce/long-lived.ts';
import type { NodeFs } from './fs.ts';
import { POSIX_SHELL } from './shell.ts';

const KILL_GRACE_MS = 2_000;
/**
 * One counter for the whole process: a worker holds one NodeProcesses per session, and two sessions (two roles of a
 * run on one machine) counting on their own named the same transient unit twice ("already loaded").
 */
let jobs = 0;
const WINDOWS = process.platform === 'win32';

export class NodeProcesses implements HostProcesses {
  readonly #fs: NodeFs;
  /** With limits (./enforce): each command starts in its own scope, or under prlimit (Linux only). */
  readonly #enforcer: Enforcer | null;
  /** Background processes' runner (./enforce/long-lived.ts): false = none (they run like any command). */
  readonly #longLivedOptions: LongLivedOptions | false;
  #longLived: LongLivedProcesses | undefined;

  constructor(
    fs: NodeFs,
    enforcer: Enforcer | null = null,
    options: { readonly longLived?: LongLivedOptions | false } = {},
  ) {
    this.#fs = fs;
    this.#enforcer = enforcer;
    this.#longLivedOptions = options.longLived ?? {};
  }

  /**
   * Long-lived children (`proc.spawn`: a VM, a dev server) each in a capped scope of their own, never the caller's
   * group (A2b.17); their cap is the host's job limits when it has them.
   */
  get longLived(): HostProcesses | undefined {
    const options = this.#longLivedOptions;
    if (options === false) return undefined;
    this.#longLived ??= new LongLivedProcesses(
      (enforcer) => new NodeProcesses(this.#fs, enforcer, { longLived: false }),
      (argument) => this.quote(argument),
      { ...options, limits: options.limits ?? this.#enforcer?.limits ?? null },
    );
    return this.#longLived;
  }

  quote(argument: string): string {
    if (WINDOWS) return `"${argument.replace(/"/g, '""')}"`;
    return `'${argument.replace(/'/g, `'\\''`)}'`;
  }

  /** Bash (or `/bin/sh` where there is none) `-c`, in its own process group, inside the job's limits when given. */
  private posix(command: string, cwd: string, env: Readonly<Record<string, string>>) {
    const enforcer = this.#enforcer;
    const shell = [POSIX_SHELL, '-c', command];
    const argv = enforcer?.limits
      ? enforcer.wrap(`cmd-${String(process.pid)}-${String((jobs += 1))}`, shell).argv
      : shell;
    const [file = '/bin/sh', ...args] = argv;
    return spawn(file, args, { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
  }

  async run(spec: ProcessSpec): Promise<ProcessExit> {
    const cwd = await this.#fs.directory(spec.cwd);
    const child = WINDOWS
      ? spawn(spec.env['ComSpec'] ?? spec.env['COMSPEC'] ?? 'cmd.exe', ['/d', '/s', '/c', `"${spec.command}"`], {
          cwd,
          env: spec.env,
          windowsVerbatimArguments: true,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        })
      : this.posix(spec.command, cwd, spec.env);
    child.stdout.on('data', (chunk: Buffer) => {
      spec.onOutput('stdout', new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
    });
    child.stderr.on('data', (chunk: Buffer) => {
      spec.onOutput('stderr', new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
    });
    child.stdin.on('error', () => {
      // The command exited without reading its input: nothing to do.
    });
    child.stdin.end(spec.stdin ?? '');
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const kill = () => {
      const pid = child.pid;
      if (pid === undefined) return;
      if (WINDOWS) {
        if (child.exitCode === null)
          spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        return;
      }
      // The group, even when the shell itself has exited: a background job it started (`server & sleep 2; check`)
      // still holds the output, and `close` waits for it (issue 2026-12-19, a 30 s timeout that never ended).
      try {
        process.kill(-pid, 'SIGTERM');
      } catch {
        child.kill('SIGTERM');
      }
      killTimer = setTimeout(() => {
        try {
          process.kill(-pid, 'SIGKILL');
        } catch {
          // Already gone.
        }
      }, KILL_GRACE_MS);
    };
    if (spec.signal.aborted) kill();
    else spec.signal.addEventListener('abort', kill, { once: true });
    try {
      return await new Promise<ProcessExit>((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code, signal) => {
          resolve({ exitCode: code, signal });
        });
      });
    } finally {
      clearTimeout(killTimer);
      spec.signal.removeEventListener('abort', kill);
      // A grandchild that kept the group alive (a background job): it goes with its command.
      if (!WINDOWS && child.pid !== undefined) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          // The group is gone.
        }
      }
    }
  }
}
