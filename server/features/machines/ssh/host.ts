/**
 * The tool host of an SSH machine (docs/architecture/ssh-machines.md): the ONE protocol implementation
 * (`createToolHost`, packages/tool-host/src/host/dispatch.ts: validation, path confinement, the permission gate,
 * limits, timeouts, cancellation, the audit) over a backend that lives on the machine — files over SFTP (./fs.ts),
 * commands, git, checkpoints, tests and terminals over exec channels (./processes.ts). Nothing is installed there
 * beyond sshd, a POSIX shell and git.
 *
 * The environment a command gets is the machine's own (its login PATH, HOME, locale), never the engine's: the host's
 * scrubbing base is empty, so only the call's own variables (and the delivered secret carriers) are added to it.
 * What it does not do: language servers, screenshots, job limits (no enforcement is announced), live file
 * watching. A Windows machine is refused when it is added.
 */
import { createHash } from 'node:crypto';
import { createToolHost } from '../../../../packages/tool-host/src/host/dispatch.ts';
import type { ToolHost } from '../../../../packages/tool-host/src/host/types.ts';
import { GitCheckpoints } from '../../../../packages/tool-host/src/node/checkpoints.ts';
import { NodeGit } from '../../../../packages/tool-host/src/node/git.ts';
import { NodeTestAdapter } from '../../../../packages/tool-host/src/node/tests.ts';
import type { AuditSink } from '../../../../packages/tool-host/src/policy/audit.ts';
import { EnvPolicy } from '../../../../packages/tool-host/src/policy/env.ts';
import type { GateOptions, PermissionGate } from '../../../../packages/tool-host/src/policy/gate.ts';
import { DEFAULT_LIMITS, type HostLimits } from '../../../../packages/tool-host/src/protocol/limits.ts';
import { shellQuote } from '../../../../packages/tool-host/src/ssh/host-key.ts';
import type { SshConnection } from './connection.ts';
import { SshFs } from './fs.ts';
import { RemoteGroups, runRemote, sshGitSpawn, sshPtyAdapter, SshProcesses } from './processes.ts';
import { SshStats } from './stats.ts';

export interface SshToolHostOptions {
  /** The live connection (reconnected when it dropped), the same one every call of the host shares. */
  readonly connection: () => Promise<SshConnection>;
  /** The folder on the machine (absolute): nothing outside it is read, written or run in. */
  readonly root: string;
  /** What the machine's `uname -s` said (lowercase): the host's platform in `hello`. */
  readonly platform: string;
  /** Groups to reap after a drop (one per machine, shared by its hosts). */
  readonly groups?: RemoteGroups;
  readonly permissions?: GateOptions | PermissionGate;
  readonly limits?: Partial<HostLimits>;
  readonly protectedPaths?: readonly string[];
  /** Checkpoints as hidden refs in the machine's repository (`refs/cuck/checkpoints/<session>/<n>`). */
  readonly checkpoints?: { readonly sessionId: string };
  /** The test command `test.run` runs by default. */
  readonly testCommand?: string;
  /** Variables in the scrubbing base (tests only: the product passes none, so the engine's never travel). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly audit?: AuditSink;
}

export interface SshToolHost extends ToolHost {
  readonly fs: SshFs;
}

export async function createSshToolHost(options: SshToolHostOptions): Promise<SshToolHost> {
  const groups = options.groups ?? new RemoteGroups();
  const first = await options.connection();
  const sftp = await first.sftp();
  const env = new EnvPolicy().build(options.env ?? {});
  const removeTree = async (absolute: string): Promise<void> => {
    const exit = await runRemote(await options.connection(), groups, {
      command: `rm -rf -- ${shellQuote(absolute)}`,
      cwd: '/',
      env,
      signal: AbortSignal.timeout(120_000),
      onOutput: () => undefined,
    });
    if (exit.exitCode !== 0) throw new Error('the folder could not be removed');
  };
  const fs = await SshFs.create(sftp, options.root, { removeTree });
  const spawn = sshGitSpawn(options.connection, fs.root, groups);
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const host = createToolHost({
    name: 'ssh-tool-host',
    version: '1.0.0',
    platform: options.platform,
    backend: {
      fs,
      processes: new SshProcesses(options.connection, fs, groups),
      git: new NodeGit(fs, { env, maxOutputBytes: limits.maxOutputBytes, spawn }),
      ...(options.checkpoints === undefined
        ? {}
        : { checkpoints: new GitCheckpoints({ root: fs.root, sessionId: options.checkpoints.sessionId, env, spawn }) }),
      tests: new NodeTestAdapter(fs, options.testCommand === undefined ? {} : { command: options.testCommand }),
      pty: sshPtyAdapter(options.connection, fs),
      stats: new SshStats(options.connection, fs.root, options.platform),
    },
    paths: { rootAbsolute: fs.root, windows: false },
    limits,
    env: { host: options.env ?? {} },
    etag: (data) => `sha256:${createHash('sha256').update(data).digest('hex')}`,
    ...(options.permissions === undefined ? {} : { permissions: options.permissions }),
    ...(options.protectedPaths === undefined ? {} : { protectedPaths: options.protectedPaths }),
    ...(options.audit === undefined ? {} : { audit: options.audit }),
  });
  return Object.assign(host, { fs });
}
