/**
 * An SSH machine's commands, git and terminals over exec channels (docs/architecture/ssh-machines.md § Commands):
 * every command is the fixed wrapper (./script.ts) with its command, folder and environment on stdin, in a process
 * group of its own on the machine. Cancel, timeout, the output limit and the kill switch end the WHOLE remote tree:
 * `kill -TERM` to the group over a second channel, `kill -KILL` after the grace, then the channel is closed.
 *
 * A connection that drops mid-command fails the call (`internal: the SSH connection dropped`); it is never re-sent,
 * so nothing runs twice. The groups still running then are killed when the machine is reached again (`orphans`).
 */
import type { ClientChannel } from 'ssh2';
import type {
  HostProcesses,
  ProcessExit,
  ProcessSpec,
  PtyAdapter,
  PtyProcess,
  PtySpawnSpec,
} from '../../../../packages/tool-host/src/host/types.ts';
import type { GitRun, GitSpawn } from '../../../../packages/tool-host/src/node/git.ts';
import { ToolFailure } from '../../../../packages/tool-host/src/protocol/errors.ts';
import { shellQuote } from '../../../../packages/tool-host/src/ssh/host-key.ts';
import type { SshConnection } from './connection.ts';
import type { SshFs } from './fs.ts';
import { header, killScript, NO_FOLDER_EXIT, PgidReader, RUN_COMMAND } from './script.ts';

const KILL_GRACE_MS = 2_000;
const STDERR_CAP = 2_000;

/** Process groups started on a machine and not seen to end (killed once the machine is reached again). */
export class RemoteGroups {
  readonly #running = new Set<number>();
  add(pgid: number): void {
    this.#running.add(pgid);
  }
  delete(pgid: number): void {
    this.#running.delete(pgid);
  }
  /** Kills every group left from a connection that dropped (best effort), on the new connection. */
  async reap(connection: SshConnection): Promise<number> {
    const groups = [...this.#running];
    this.#running.clear();
    for (const pgid of groups) {
      const script = killScript(pgid, 'KILL');
      if (script !== null) await connection.run(script).catch(() => undefined);
    }
    return groups.length;
  }
}

export interface RemoteRun {
  readonly command: string;
  /** Absolute folder on the machine (already confined). */
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly stdin?: string;
  readonly signal: AbortSignal;
  readonly onOutput: (stream: 'stdout' | 'stderr', chunk: Uint8Array) => void;
}

/** Runs one command through the wrapper on `connection`, killing its group on abort. */
export async function runRemote(connection: SshConnection, groups: RemoteGroups, run: RemoteRun): Promise<ProcessExit> {
  if (run.signal.aborted) return { exitCode: null, signal: 'SIGTERM' };
  let channel: ClientChannel;
  try {
    channel = await connection.exec(RUN_COMMAND);
  } catch {
    throw new ToolFailure('internal', 'the SSH connection dropped');
  }
  const reader = new PgidReader();
  let aborted = false;
  let killer: ReturnType<typeof setTimeout> | undefined;
  const signalGroup = (signal: 'TERM' | 'KILL'): void => {
    const script = reader.pgid === null ? null : killScript(reader.pgid, signal);
    if (script !== null) void connection.run(script).catch(() => undefined);
  };
  const onAbort = (): void => {
    if (aborted) return;
    aborted = true;
    signalGroup('TERM');
    killer = setTimeout(() => {
      signalGroup('KILL');
      channel.close();
    }, KILL_GRACE_MS);
  };
  run.signal.addEventListener('abort', onAbort, { once: true });
  try {
    return await new Promise<ProcessExit>((resolve, reject) => {
      let exit: { code: number | null; signal: string | null } | null = null;
      let folderMissing = false;
      channel.on('data', (chunk: Buffer) => {
        run.onOutput('stdout', new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
      });
      channel.stderr.on('data', (chunk: Buffer) => {
        const before = reader.pgid;
        const passed = reader.push(chunk);
        if (before === null && reader.pgid !== null) {
          groups.add(reader.pgid);
          // Aborted before the group was known: it is now.
          if (aborted) signalGroup('TERM');
        }
        if (passed.length > 0) {
          if (reader.pgid === null && Buffer.from(passed).toString('utf8').includes('cc-ssh: the folder is not there'))
            folderMissing = true;
          run.onOutput('stderr', passed);
        }
      });
      channel.on('exit', (code: number | null, signalName?: string) => {
        exit = { code: typeof code === 'number' ? code : null, signal: signalName ?? null };
      });
      channel.on('close', () => {
        const rest = reader.end();
        if (rest.length > 0) run.onOutput('stderr', rest);
        if (reader.pgid !== null) groups.delete(reader.pgid);
        if (aborted) {
          resolve({ exitCode: null, signal: 'SIGTERM' });
          return;
        }
        if (exit === null) {
          // No exit status: the connection went away under the command (its group is reaped on reconnect).
          if (reader.pgid !== null) groups.add(reader.pgid);
          reject(new ToolFailure('internal', 'the SSH connection dropped'));
          return;
        }
        if (folderMissing && exit.code === NO_FOLDER_EXIT) {
          reject(new ToolFailure('not_found', 'the folder is not there on the machine'));
          return;
        }
        resolve({ exitCode: exit.code, signal: exit.signal === null ? null : `SIG${exit.signal}` });
      });
      channel.write(header({ command: run.command, cwd: run.cwd, env: run.env }));
      channel.end(run.stdin ?? '');
    });
  } finally {
    run.signal.removeEventListener('abort', onAbort);
    clearTimeout(killer);
  }
}

export class SshProcesses implements HostProcesses {
  readonly #connection: () => Promise<SshConnection>;
  readonly #fs: SshFs;
  readonly #groups: RemoteGroups;

  constructor(connection: () => Promise<SshConnection>, fs: SshFs, groups: RemoteGroups) {
    this.#connection = connection;
    this.#fs = fs;
    this.#groups = groups;
  }

  quote(argument: string): string {
    return shellQuote(argument);
  }

  async run(spec: ProcessSpec): Promise<ProcessExit> {
    const cwd = await this.#fs.directory(spec.cwd);
    const connection = await this.#connection();
    return runRemote(connection, this.#groups, {
      command: spec.command,
      cwd,
      env: spec.env,
      ...(spec.stdin === undefined ? {} : { stdin: spec.stdin }),
      signal: spec.signal,
      onOutput: (stream, chunk) => {
        spec.onOutput(stream, chunk);
      },
    });
  }
}

/** git on the machine, in the root (`git -C`), through the same wrapper (argv quoted, the message on stdin). */
export function sshGitSpawn(connection: () => Promise<SshConnection>, root: string, groups: RemoteGroups): GitSpawn {
  return async (argv, options): Promise<GitRun> => {
    if (options.signal.aborted) throw new ToolFailure('cancelled', 'cancelled');
    const out: Buffer[] = [];
    let outBytes = 0;
    let stderr = '';
    const exit = await runRemote(await connection(), groups, {
      command: ['git', '-C', root, ...argv].map(shellQuote).join(' '),
      cwd: root,
      env: options.env,
      ...(options.stdin === undefined ? {} : { stdin: options.stdin }),
      signal: options.signal,
      onOutput: (stream, chunk) => {
        if (stream === 'stdout') {
          outBytes += chunk.length;
          if (outBytes <= options.maxOutputBytes) out.push(Buffer.from(chunk));
        } else if (stderr.length < STDERR_CAP) stderr += Buffer.from(chunk).toString('utf8');
      },
    });
    if (exit.exitCode === 127 && /not found/i.test(stderr))
      throw new ToolFailure('unsupported', 'git is not installed on this machine');
    return { stdout: Buffer.concat(out).toString('utf8'), stderr: stderr.slice(0, STDERR_CAP), code: exit.exitCode };
  };
}

/**
 * Terminals on the machine: a PTY exec channel running the account's login shell in the folder. The channel opens
 * after `spawn` returns, so input written before is held and sent once it is open.
 */
export function sshPtyAdapter(connection: () => Promise<SshConnection>, fs: SshFs): PtyAdapter {
  return {
    spawn(spec: PtySpawnSpec): PtyProcess {
      const dataListeners: ((data: string) => void)[] = [];
      const exitListeners: ((code: number | null) => void)[] = [];
      let channel: ClientChannel | null = null;
      let held = '';
      let size = { cols: spec.cols, rows: spec.rows };
      const state = { killed: false };
      let exitCode: number | null = null;
      const finish = (code: number | null) => {
        for (const listener of exitListeners) listener(code);
      };
      void (async () => {
        const cwd = await fs.directory(spec.cwd);
        const shell = spec.shell === undefined ? '"${SHELL:-/bin/sh}"' : shellQuote(spec.shell);
        const opened = await (await connection()).exec(`cd -- ${shellQuote(cwd)} && exec ${shell} -l`, { pty: size });
        channel = opened;
        if (state.killed) {
          opened.close();
          return;
        }
        opened.on('data', (chunk: Buffer) => {
          const text = chunk.toString('utf8');
          for (const listener of dataListeners) listener(text);
        });
        opened.on('exit', (code: number | null) => {
          exitCode = typeof code === 'number' ? code : null;
        });
        opened.on('close', () => {
          finish(exitCode);
        });
        if (held !== '') opened.write(held);
        held = '';
        opened.setWindow(size.rows, size.cols, 0, 0);
      })().catch(() => {
        finish(null);
      });
      return {
        shell: spec.shell ?? 'login shell',
        onData(listener) {
          dataListeners.push(listener);
        },
        onExit(listener) {
          exitListeners.push(listener);
        },
        write(data) {
          if (channel === null) held += data;
          else channel.write(data);
        },
        resize(cols, rows) {
          size = { cols, rows };
          channel?.setWindow(rows, cols, 0, 0);
        },
        kill() {
          state.killed = true;
          channel?.close();
        },
      };
    },
  };
}
