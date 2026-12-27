/**
 * A worker session placed in a SANDBOX (A3.6, protocol 1.2 `placement: 'sandbox'`): the files are the project folder
 * on the worker (the tool host reads and writes them, confined as ever), but every command, test and git call runs in
 * the container the worker's runner makes for that folder (runner/src/worker-mode: one template, network none, the
 * folder as `/work`, the sandbox user). The same split as the server's sandbox execution
 * (server/features/code/sandbox-execution.ts), over the worker's own runner instead of the hub's link to one.
 *
 * Disposing the host (the lease ends, the kill switch) aborts every running command, and an abort kills the
 * command's process tree inside the sandbox from a second exec (the engine has no call that kills one exec).
 * Terminals are the worker wire's `tty.*` frames, not this host's (./terminals.ts, A3.6).
 */
import { createHash, randomUUID } from 'node:crypto';
import { createToolHost } from '../../../tool-host/src/host/dispatch.ts';
import type { HostProcesses, ProcessExit, ProcessSpec, ToolHost } from '../../../tool-host/src/host/types.ts';
import { NodeFs } from '../../../tool-host/src/node/fs.ts';
import { NodeGit, type GitRun, type GitSpawn } from '../../../tool-host/src/node/git.ts';
import { NodeTestAdapter } from '../../../tool-host/src/node/tests.ts';
import { EnvPolicy } from '../../../tool-host/src/policy/env.ts';
import { CommandPolicy, DEFAULT_DENY_PATTERNS } from '../../../tool-host/src/policy/commands.ts';
import { ToolFailure } from '../../../tool-host/src/protocol/errors.ts';
import { DEFAULT_LIMITS } from '../../../tool-host/src/protocol/limits.ts';
import type { SessionOpenMessage } from '../../../tool-host/src/protocol/worker.ts';
import { RequestError } from '../../../../runner/src/strict.ts';
import type { WorkerSandboxes } from '../../../../runner/src/worker-mode/index.ts';

export const WORK = '/work';
const SANDBOX_ENV: Readonly<Record<string, string>> = {
  PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
  HOME: '/tmp',
  LANG: 'C.UTF-8',
};
/** Past the tool host's longest command, so its own timeout (a clean kill) fires first. */
const EXEC_CAP_SECONDS = 15 * 60;
const KILL_GRACE_MS = 2_000;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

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
const GIT =
  'if [ -n "${CC_STDIN+x}" ]; then printf %s "$CC_STDIN" | (unset CC_STDIN; exec git "$@"); else exec git "$@" < /dev/null; fi';

const envArgs = (env: Readonly<Record<string, string>>): string[] =>
  Object.entries(env).flatMap(([name, value]) =>
    ENV_NAME.test(name) && !value.includes('\0') && !name.startsWith('CC_') ? [`${name}=${value}`] : [],
  );

const workPath = (rel: string): string => (rel === '.' || rel === '' ? WORK : `${WORK}/${rel}`);

/** The session's sandbox: ensured on first use, and again when the runner stopped it since (idle, killed). */
class SessionSandbox {
  readonly sandboxes: WorkerSandboxes;
  readonly folder: string;
  readonly lease: string;
  /** The runner profile the lease's request chose (A3.9); undefined: the runner's default. */
  readonly profile: string | undefined;
  #id: Promise<string> | null = null;
  constructor(sandboxes: WorkerSandboxes, folder: string, lease: string, profile?: string) {
    this.sandboxes = sandboxes;
    this.folder = folder;
    this.lease = lease;
    this.profile = profile;
  }
  #ensure(): Promise<string> {
    return this.sandboxes.ensure(this.folder, this.lease, this.profile);
  }
  /** Makes (or starts) the sandbox now, so a folder the runner refuses refuses the session, not its first call. */
  async ready(): Promise<void> {
    this.#id = this.#ensure();
    await this.#id;
  }
  async run<T>(call: (sandboxId: string) => Promise<T>): Promise<T> {
    this.#id ??= this.#ensure();
    try {
      return await call(await this.#id);
    } catch (error) {
      // Stopped since (idle, the watchdog) or gone: ensure it again, once.
      if (!(error instanceof RequestError) || (error.code !== 'refused' && error.code !== 'not_found')) throw error;
      this.#id = this.#ensure();
      return call(await this.#id);
    }
  }
}

class SandboxProcesses implements HostProcesses {
  readonly sandbox: SessionSandbox;
  constructor(sandbox: SessionSandbox) {
    this.sandbox = sandbox;
  }

  quote(argument: string): string {
    return `'${argument.replace(/'/g, `'\\''`)}'`;
  }

  async run(spec: ProcessSpec): Promise<ProcessExit> {
    if (spec.signal.aborted) return { exitCode: null, signal: 'SIGTERM' };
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
    let sandboxId: string | null = null;
    const kill = (signal: 'TERM' | 'KILL'): void => {
      if (sandboxId === null) return;
      const id = sandboxId;
      void this.sandbox.sandboxes
        .exec(id, ['/bin/sh', '-c', KILL, 'cc-kill', pidFile, signal], WORK, 30)
        .catch(() => undefined);
    };
    let killer: ReturnType<typeof setTimeout> | undefined;
    const cancel = { killed: false };
    const onAbort = (): void => {
      cancel.killed = true;
      kill('TERM');
      killer = setTimeout(() => {
        kill('KILL');
      }, KILL_GRACE_MS);
    };
    spec.signal.addEventListener('abort', onAbort, { once: true });
    try {
      const result = await this.sandbox.run((id) => {
        sandboxId = id;
        return this.sandbox.sandboxes.exec(id, argv, workPath(spec.cwd), EXEC_CAP_SECONDS);
      });
      if (result.stdout !== '') spec.onOutput('stdout', result.stdout);
      if (result.stderr !== '') spec.onOutput('stderr', result.stderr);
      if (result.timedOut) return { exitCode: null, signal: 'SIGKILL' };
      // 128 + n: the shell reporting a signal (the kill above, or the sandbox's own).
      if (cancel.killed && result.exitCode > 128) return { exitCode: null, signal: 'SIGTERM' };
      return { exitCode: result.exitCode, signal: null };
    } finally {
      spec.signal.removeEventListener('abort', onAbort);
      clearTimeout(killer);
    }
  }
}

/**
 * git in a session's sandbox, outside its tool host (A3.5 sync and collect, ./sync.ts): the same container as the
 * session's commands (`ensure` answers the folder's one sandbox), the folder as `/work`, the sandbox user, network
 * none, so a repository the sandbox wrote never runs anything on the worker itself.
 */
export function sandboxGit(
  sandboxes: WorkerSandboxes,
  folder: string,
  lease: string,
): (args: readonly string[]) => Promise<GitRun> {
  const sandbox = new SessionSandbox(sandboxes, folder, lease);
  const env = new EnvPolicy().build(SANDBOX_ENV);
  return async (args) => {
    const argv = ['/usr/bin/env', '-i', ...envArgs(env), '/bin/sh', '-c', GIT, 'cc-git', ...args];
    const result = await sandbox.run((id) => sandboxes.exec(id, argv, WORK, EXEC_CAP_SECONDS));
    return {
      stdout: result.stdout,
      stderr: result.stderr.slice(0, 2_000),
      code: result.timedOut ? null : result.exitCode,
    };
  };
}

/** The tool host for a sandbox session on `folder` (already confined to the worker's roots by the caller). */
export async function sandboxHost(
  open: SessionOpenMessage,
  folder: string,
  sandboxes: WorkerSandboxes,
  allowBypass: boolean,
  profile?: string,
): Promise<ToolHost> {
  const fs = await NodeFs.create(folder);
  const sandbox = new SessionSandbox(sandboxes, fs.root, open.s, profile);
  await sandbox.ready();
  const spawn: GitSpawn = async (args, options): Promise<GitRun> => {
    if (options.signal.aborted) throw new ToolFailure('cancelled', 'cancelled');
    const stdin = options.stdin === undefined ? [] : [`CC_STDIN=${options.stdin}`];
    const argv = ['/usr/bin/env', '-i', ...envArgs(options.env), ...stdin, '/bin/sh', '-c', GIT, 'cc-git', ...args];
    const result = await sandbox.run((id) => sandboxes.exec(id, argv, WORK, 120));
    if (result.exitCode === 127 && /not found/i.test(result.stderr))
      throw new ToolFailure('unsupported', 'git is not installed in this sandbox');
    return {
      stdout: result.stdout,
      stderr: result.stderr.slice(0, 2_000),
      code: result.timedOut ? null : result.exitCode,
    };
  };
  const env = new EnvPolicy().build(SANDBOX_ENV);
  return createToolHost({
    name: 'worker-sandbox',
    version: '1.0.0',
    platform: 'linux',
    backend: {
      fs,
      processes: new SandboxProcesses(sandbox),
      git: new NodeGit(fs, { env, maxOutputBytes: DEFAULT_LIMITS.maxOutputBytes, spawn }),
      tests: new NodeTestAdapter(fs, { printedRoot: WORK }),
    },
    paths: { rootAbsolute: fs.root },
    env: { host: SANDBOX_ENV },
    permissions: {
      mode: open.permissionMode,
      allowBypass,
      commands: new CommandPolicy({ allow: [], deny: DEFAULT_DENY_PATTERNS }),
    },
    etag: (data) => `sha256:${createHash('sha256').update(data).digest('hex')}`,
  });
}
