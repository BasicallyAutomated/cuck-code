/**
 * The Node tool host: the protocol over a real folder (the CLI's local tools, the tests' reference host).
 *
 *   const host = await createNodeToolHost({ root: process.cwd(), permissions: { mode: 'ask', ask } });
 *   const result = await host.call({ id: '1', tool: 'fs.read', input: { path: 'README.md' } });
 */
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { createToolHost, type ToolHostOptions } from '../host/dispatch.ts';
import type { PtyAdapter, ToolHost } from '../host/types.ts';
import { EnvPolicy } from '../policy/env.ts';
import type { AuditEntry, AuditSink } from '../policy/audit.ts';
import { DEFAULT_LIMITS } from '../protocol/limits.ts';
import { NodeFs } from './fs.ts';
import { GitCheckpoints } from './checkpoints.ts';
import { NodeGit } from './git.ts';
import { NodeProcesses } from './process.ts';
import { createPipePtyAdapter } from './pty.ts';
import { NodeProcessList } from './proc-list.ts';
import { NodeStats } from './stats.ts';
import { NodeTestAdapter, type NodeTestOptions } from './tests.ts';
import {
  createEnforcer,
  withEnforcement,
  type EnforcementFacts,
  type ExternalGate,
  type JobLimits,
} from './enforce/index.ts';
import type { LongLivedOptions } from './enforce/long-lived.ts';
import type { LanguageServerSpec } from '../lsp/client.ts';
import { detectLanguageServers, nodeLanguageServers } from '../lsp/node.ts';
import { languageServerHost } from '../lsp/index.ts';

export { NodeFs } from './fs.ts';
export { CHECKPOINT_REF_PREFIX, GitCheckpoints, type GitCheckpointOptions } from './checkpoints.ts';
export { NodeGit, type GitFiles, type GitRun, type GitSpawn, type NodeGitOptions } from './git.ts';
export {
  gitConfigEnv,
  MAX_DRIVER_KEYS,
  NEUTRAL_GIT_CONFIG,
  neutralGitEnv,
  neutralGitSpawn,
  DRIVER_KEYS,
} from './git-safety.ts';
export { NodeProcesses } from './process.ts';
export {
  killStored,
  readStoredLog,
  spawnStored,
  storedPaths,
  STORED_READ_LIMIT,
  type StoredProcess,
  type StoredRead,
  type StoredSpawn,
} from './stored-log.ts';
export {
  createPipePtyAdapter,
  createScriptPtyAdapter,
  defaultPtyAdapter,
  findScript,
  fromNodePtyModule,
  prefixedPtyAdapter,
  type NodePtyLike,
} from './pty.ts';
export { webSocketChannel, type WebSocketLike } from './ws.ts';
export { NodeStats, parseMeminfo, parseProcStat } from './stats.ts';
export { NodeTestAdapter, type NodeTestOptions, type TestFiles } from './tests.ts';
export * from './enforce/index.ts';
export { serveStdio, spawnToolHost, nodeStreamChannel } from './stdio.ts';
export {
  detectLanguageServers,
  findBinary,
  nodeLanguageServers,
  nodeLspSpawner,
  typescriptServer,
  TYPESCRIPT_LANGUAGE_IDS,
} from '../lsp/node.ts';

export interface NodeToolHostOptions extends Partial<
  Pick<ToolHostOptions, 'limits' | 'permissions' | 'protectedPaths' | 'newId' | 'now'>
> {
  /** The project folder (the grant): nothing outside it is read, written or run in. */
  readonly root: string;
  readonly tests?: NodeTestOptions;
  /** Terminals: a node-pty adapter (`fromNodePtyModule`), `'pipe'` (default) or null (no `pty.*`). */
  readonly pty?: PtyAdapter | 'pipe' | null;
  /** Default true (git tools answer `not_a_repository` outside a repository, `unsupported` without git). */
  readonly git?: boolean | { readonly binary?: string; readonly runHooks?: boolean };
  /**
   * Keep checkpoints as hidden git refs (`refs/cuck/checkpoints/<sessionId>/<n>`, ./checkpoints.ts) instead of in
   * memory. Needs git and a repository; omitted: in memory for the host's lifetime.
   */
  readonly checkpoints?: { readonly sessionId: string };
  /** Host variables passed to commands as they are (besides the scrubbed base). */
  readonly envPassthrough?: readonly string[];
  /** The environment to scrub (default process.env). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Another audit sink besides the in-memory log (`jsonlAuditSink(path)`). */
  readonly audit?: AuditSink;
  /**
   * Language servers for the `lsp.*` tools (protocol 1.4, A5.4): the servers to run, `false` for none. Default: the
   * ones the project itself installs (`detectLanguageServers`: its `node_modules/.bin`); a sandbox or worker with a
   * server on PATH passes `detectLanguageServers(root, env, { searchPath: true })`. None: the tools are not
   * announced. A server starts on first use, in the project folder, with the scrubbed environment.
   */
  readonly lsp?: false | { readonly servers: readonly LanguageServerSpec[] };
  /**
   * Enforcement (protocol 1.2, ./enforce): the machine is probed and the report announced in `hello` and `sys.stats`
   * (default). With `limits`, every command runs inside them (a worker's lease). `false`: no probe, no report.
   * `longLived`: background processes' own scope (./enforce/long-lived.ts; default on, capped at `limits` when
   * given); `false` runs them in the host's group like any command.
   * `gate`: the machine's own memory gate (./enforce/gate.ts). Every command — background ones included, which then
   * run like any command rather than in a scope of their own — runs under the gate's command line instead.
   */
  readonly enforce?:
    | false
    | {
        readonly limits?: JobLimits | null;
        readonly facts?: EnforcementFacts;
        readonly longLived?: LongLivedOptions | false;
        readonly gate?: ExternalGate | null;
      };
}

export interface NodeToolHost extends ToolHost {
  readonly fs: NodeFs;
}

/** Appends each audit entry as one JSON line (the file is the user's; entries hold no contents or secrets). */
export function jsonlAuditSink(file: string): AuditSink {
  return {
    record(entry: AuditEntry) {
      appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    },
  };
}

export async function createNodeToolHost(options: NodeToolHostOptions): Promise<NodeToolHost> {
  const fs = await NodeFs.create(options.root);
  const hostEnv = options.env ?? process.env;
  const passthrough = options.envPassthrough ?? [];
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const gitOptions =
    options.git === undefined || options.git === true ? {} : options.git === false ? null : options.git;
  const git =
    gitOptions === null
      ? undefined
      : new NodeGit(fs, {
          env: new EnvPolicy({ passthrough }).build(hostEnv),
          maxOutputBytes: limits.maxOutputBytes,
          ...gitOptions,
        });
  const checkpoints =
    options.checkpoints === undefined || gitOptions === null
      ? undefined
      : new GitCheckpoints({
          root: fs.root,
          sessionId: options.checkpoints.sessionId,
          env: new EnvPolicy({ passthrough }).build(hostEnv),
          ...(gitOptions.binary === undefined ? {} : { binary: gitOptions.binary }),
        });
  const pty =
    options.pty === null
      ? undefined
      : options.pty === undefined || options.pty === 'pipe'
        ? createPipePtyAdapter(fs)
        : options.pty;
  const enforcer =
    options.enforce === false
      ? null
      : await createEnforcer(options.enforce?.limits ?? null, options.enforce?.facts, options.enforce?.gate);
  const gated = enforcer?.gate != null;
  const stats = new NodeStats(fs.root);
  const languageServers =
    options.lsp === false ? [] : (options.lsp?.servers ?? detectLanguageServers(fs.root, hostEnv));
  const host = createToolHost({
    name: 'node-tool-host',
    version: '1.0.0',
    platform: process.platform,
    backend: {
      fs,
      processes: new NodeProcesses(
        fs,
        enforcer,
        gated
          ? { longLived: false }
          : options.enforce === false || options.enforce?.longLived === undefined
            ? {}
            : { longLived: options.enforce.longLived },
      ),
      processList: new NodeProcessList(),
      ...(git ? { git } : {}),
      ...(checkpoints ? { checkpoints } : {}),
      tests: new NodeTestAdapter(fs, options.tests ?? {}),
      ...(pty ? { pty } : {}),
      stats: enforcer === null ? stats : withEnforcement(stats, enforcer.report),
      ...(languageServers.length === 0
        ? {}
        : { lsp: languageServerHost(nodeLanguageServers(fs.root, languageServers)) }),
    },
    paths: { rootAbsolute: fs.root, windows: process.platform === 'win32' },
    limits,
    env: { host: hostEnv, passthrough },
    etag: (data) => `sha256:${createHash('sha256').update(data).digest('hex')}`,
    ...(enforcer === null ? {} : { enforcement: enforcer.report }),
    ...(options.permissions === undefined ? {} : { permissions: options.permissions }),
    ...(options.protectedPaths === undefined ? {} : { protectedPaths: options.protectedPaths }),
    ...(options.audit === undefined ? {} : { audit: options.audit }),
    ...(options.newId === undefined ? {} : { newId: options.newId }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  return Object.assign(host, { fs });
}
