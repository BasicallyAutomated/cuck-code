/**
 * The old hosted build's execution (./execution.ts): the project's sandbox, through the runner's closed vocabulary. The runner
 * takes argv and a cwd under /work and nothing else (no environment, no stdin, no user), so:
 *
 *  - the scrubbed environment travels as `env -i NAME=value …` (names checked here), and stdin (a commit message) as
 *    one more variable piped in and unset before the command sees it;
 *  - a command writes its shell's pid into the sandbox's own /tmp, so a cancel or a timeout kills its process tree
 *    from a second exec (the engine has no call that kills one exec);
 *  - output comes back whole when the command ends (the runner buffers it, capped at 1 MiB a stream).
 *
 * A sandbox stops when idle (A1.9); a call that finds it stopped ensures it again once and retries.
 */
import { randomUUID } from 'node:crypto';
import type { HostProcesses, ProcessExit, ProcessSpec } from '../../../packages/tool-host/src/host/types.ts';
import type { GitRun, GitSpawn } from '../../../packages/tool-host/src/node/git.ts';
import { ToolFailure } from '../../../packages/tool-host/src/protocol/errors.ts';
import { HttpError } from '../../core/errors.ts';
import type { ExecResult, SandboxService } from '../sandboxes/service.ts';
import type { SecretEnvSource } from '../project-secrets/env.ts';
import { atExecBoundary, redactingStream } from '../project-secrets/exec-boundary.ts';
import { SANDBOX_ENV, type Execution, type OpenedTerminal, type TerminalSink } from './execution.ts';

export const WORK = '/work';
/** A runner exec's own cap: past the tool host's longest command, so the host's timeout (a clean kill) fires first. */
const EXEC_CAP_SECONDS = 15 * 60;
const KILL_GRACE_MS = 2_000;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PTY_CHUNK = 32 * 1024;

/** The project's sandbox: its id now (ensured), and again after it was found stopped. */
export interface SandboxHandle {
  readonly runnerId: string;
  current(): Promise<string>;
  renew(): Promise<string>;
}

/** `rel` (root-relative, already confined) as the sandbox sees it. */
export function workPath(rel: string): string {
  return rel === '.' || rel === '' ? WORK : `${WORK}/${rel}`;
}

function envArgs(env: Readonly<Record<string, string>>): string[] {
  return Object.entries(env).flatMap(([name, value]) =>
    ENV_NAME.test(name) && !value.includes('\0') && !name.startsWith('CC_') ? [`${name}=${value}`] : [],
  );
}

/** A call into the sandbox, retried once on a stopped (idle-stopped, killed) sandbox. */
async function inSandbox<T>(handle: SandboxHandle, call: (sandboxId: string) => Promise<T>): Promise<T> {
  const sandboxId = await handle.current();
  try {
    return await call(sandboxId);
  } catch (error) {
    if (!(error instanceof HttpError) || (error.code !== 'forbidden' && error.code !== 'not_found')) throw error;
    return call(await handle.renew());
  }
}

// `$1` the pid file, `$2` the command line; stdin (when set) arrives as CC_STDIN and is unset before the command.
const RUN = [
  'p="$1"; c="$2"; printf %s "$$" > "$p"',
  'if [ -n "${CC_STDIN+x}" ]; then printf %s "$CC_STDIN" | (unset CC_STDIN; /bin/sh -c "$c"); else /bin/sh -c "$c" < /dev/null; fi',
  's=$?; rm -f "$p"; exit "$s"',
].join('\n');

// Kills the tree under the pid in file `$1` with signal `$2`, children first.
const KILL = [
  't() { for c in $(grep -l "^PPid:[[:space:]]*$1\\$" /proc/[0-9]*/status 2>/dev/null | cut -d/ -f3); do t "$c" "$2"; done; kill "-$2" "$1" 2>/dev/null; }',
  '[ -f "$1" ] && t "$(cat "$1")" "$2"; true',
].join('\n');

// Git with its arguments after `$0`; stdin as for RUN.
const GIT = [
  'if [ -n "${CC_STDIN+x}" ]; then printf %s "$CC_STDIN" | (unset CC_STDIN; exec git "$@"); else exec git "$@" < /dev/null; fi',
].join('\n');

class SandboxProcesses implements HostProcesses {
  readonly #sandboxes: SandboxService;
  readonly #handle: SandboxHandle;
  readonly #secrets: SecretEnvSource | undefined;

  constructor(sandboxes: SandboxService, handle: SandboxHandle, secrets?: SecretEnvSource) {
    this.#sandboxes = sandboxes;
    this.#handle = handle;
    this.#secrets = secrets;
  }

  quote(argument: string): string {
    return `'${argument.replace(/'/g, `'\\''`)}'`;
  }

  async run(spec: ProcessSpec): Promise<ProcessExit> {
    const pidFile = `/tmp/.cc-run-${randomUUID()}`;
    const stdin = spec.stdin === undefined || spec.stdin === '' ? [] : [`CC_STDIN=${spec.stdin}`];
    const argv = [
      '/usr/bin/env',
      '-i',
      ...envArgs(spec.env),
      ...stdin,
      '/bin/sh',
      '-c',
      RUN,
      'cc-run',
      pidFile,
      spec.command,
    ];
    const runnerId = this.#handle.runnerId;
    let sandboxId: string | null = null;
    const kill = async (signal: 'TERM' | 'KILL') => {
      if (sandboxId === null) return;
      await this.#sandboxes
        .exec(runnerId, sandboxId, ['/bin/sh', '-c', KILL, 'cc-kill', pidFile, signal], WORK, 30)
        .catch(() => undefined);
    };
    let killer: ReturnType<typeof setTimeout> | undefined;
    const cancel = { killed: false };
    const onAbort = () => {
      cancel.killed = true;
      void kill('TERM');
      killer = setTimeout(() => void kill('KILL'), KILL_GRACE_MS);
    };
    if (spec.signal.aborted) return { exitCode: null, signal: 'SIGTERM' };
    // A3.14: the project's secrets are resolved HERE, at the runner's exec boundary, and ride the request's env
    // (names only in the argv); the output is scrubbed of them before the tool host sees it.
    const prepared = await atExecBoundary(this.#secrets, argv);
    spec.signal.addEventListener('abort', onAbort, { once: true });
    let result: ExecResult;
    try {
      result = await inSandbox(this.#handle, (id) => {
        sandboxId = id;
        return this.#sandboxes.exec(runnerId, id, prepared.argv, workPath(spec.cwd), EXEC_CAP_SECONDS, prepared.env);
      });
    } finally {
      spec.signal.removeEventListener('abort', onAbort);
      clearTimeout(killer);
    }
    if (result.stdout !== '') spec.onOutput('stdout', prepared.redact(result.stdout));
    if (result.stderr !== '') spec.onOutput('stderr', prepared.redact(result.stderr));
    if (result.timedOut) return { exitCode: null, signal: 'SIGKILL' };
    // 128 + n: the shell reporting a signal (the kill above, or the sandbox's own).
    if (cancel.killed && result.exitCode > 128) return { exitCode: null, signal: 'SIGTERM' };
    return { exitCode: result.exitCode, signal: null };
  }
}

/**
 * `secrets` (A3.14): the caller's view of the project's secrets (server/features/project-secrets/resolver.ts ›
 * `secretEnvFor`). Commands receive them by name; their output and the terminal's are redacted of them. Git commands
 * get none.
 */
export function sandboxExecution(
  sandboxes: SandboxService,
  handle: SandboxHandle,
  secrets?: SecretEnvSource,
): Execution {
  const gitSpawn: GitSpawn = async (args, options): Promise<GitRun> => {
    if (options.signal.aborted) throw new ToolFailure('cancelled', 'cancelled');
    const stdin = options.stdin === undefined ? [] : [`CC_STDIN=${options.stdin}`];
    const argv = ['/usr/bin/env', '-i', ...envArgs(options.env), ...stdin, '/bin/sh', '-c', GIT, 'cc-git', ...args];
    const result = await inSandbox(handle, (id) => sandboxes.exec(handle.runnerId, id, argv, WORK, 120));
    if (result.exitCode === 127 && /not found/i.test(result.stderr)) {
      throw new ToolFailure('unsupported', 'git is not installed in this sandbox');
    }
    return {
      stdout: result.stdout,
      stderr: result.stderr.slice(0, 2_000),
      code: result.timedOut ? null : result.exitCode,
    };
  };
  return {
    printedRoot: WORK,
    baseEnv: SANDBOX_ENV,
    processes: new SandboxProcesses(sandboxes, handle, secrets),
    gitSpawn,
    async openTerminal(size, sink: TerminalSink): Promise<OpenedTerminal> {
      let ptyId = '';
      // A3.14: the terminal's output is redacted of the project's secrets (a value split across chunks included).
      const out = await redactingStream(secrets, (text) => {
        sink.data(text);
      });
      const opened = await inSandbox(handle, (id) =>
        sandboxes.ptyOpen(
          handle.runnerId,
          id,
          { cols: size.cols, rows: size.rows, cwd: workPath(size.cwd) },
          (frame) => {
            if (frame.kind === 'pty.data') out.write(frame.data);
            else {
              out.flush();
              sink.exit(frame.exitCode);
            }
          },
        ),
      );
      ptyId = opened.ptyId;
      return {
        shell: opened.shell,
        async input(data) {
          // The runner takes at most 64 KiB a frame (runner/src/vocabulary.ts › MAX_PTY_INPUT): a paste goes in parts.
          for (let at = 0; at < data.length; at += PTY_CHUNK) {
            await sandboxes.ptyInput(handle.runnerId, ptyId, data.slice(at, at + PTY_CHUNK));
          }
        },
        resize: (cols, rows) => sandboxes.ptyResize(handle.runnerId, ptyId, cols, rows),
        async close() {
          try {
            return (await sandboxes.ptyClose(handle.runnerId, ptyId)).exitCode;
          } catch {
            return null; // Already ended (the sandbox stopped): its exit was streamed.
          }
        },
      };
    },
  };
}
