/**
 * What a host is made of. `createToolHost` (./dispatch.ts) implements the protocol — validation, path
 * confinement, the permission gate, limits, timeouts, cancellation, the audit log and every tool's semantics —
 * over a small BACKEND: a file system, a process runner, git, a test adapter and a PTY adapter. The Node host and
 * the in-memory host are two backends; a Rust host reimplements the whole (and must pass the conformance suite).
 *
 * Backend paths are already normalized root-relative POSIX paths (`.` is the root); a backend's own job is the
 * other half of confinement: never let a symlink take an operation outside the root (`outside_root`).
 */
import type {
  CallEvent,
  Checkpoint,
  CheckpointFile,
  FsEntryKind,
  GitBranchCreateInput,
  GitBranchListOutput,
  GitBranchOutput,
  GitCommitInput,
  GitCommitOutput,
  GitDiffInput,
  GitDiffOutput,
  GitLogInput,
  GitLogOutput,
  GitStatusOutput,
  HostEvent,
  ProcListOutput,
  SysStatsOutput,
  TestReportFormat,
  TestSuite,
  Termination,
  ToolResult,
} from '../protocol/tools.ts';
import type { HostHello } from '../protocol/messages.ts';
import type { HostLsp } from '../lsp/dispatch.ts';
import type { PermissionGate } from '../policy/gate.ts';
import type { MemoryAuditLog } from '../policy/audit.ts';

export interface FsStat {
  readonly kind: FsEntryKind;
  readonly size: number;
  readonly mtimeMs: number;
}

export interface FsDirent {
  readonly name: string;
  /** The entry itself (a symlink is `symlink`, not what it points to). */
  readonly kind: FsEntryKind;
}

/**
 * The project's files. Methods that FOLLOW symlinks (stat, readFile, writeFile, readDir) must refuse a resolution
 * that leaves the root; methods that act on the entry itself (lstat, rename, remove) must refuse a parent chain
 * that leaves it. Missing entries: `stat`/`lstat` answer null, the others throw ToolFailure `not_found`.
 */
export interface HostFileSystem {
  lstat(rel: string): Promise<FsStat | null>;
  stat(rel: string): Promise<FsStat | null>;
  readFile(rel: string): Promise<Uint8Array>;
  /** `length` bytes from `offset` (fewer at the end of the file), without reading the rest. Same confinement as `readFile`. */
  readRange(rel: string, offset: number, length: number): Promise<Uint8Array>;
  /** Creates missing parent directories when `createDirs`. */
  writeFile(rel: string, data: Uint8Array, options: { readonly createDirs: boolean }): Promise<void>;
  readDir(rel: string): Promise<FsDirent[]>;
  mkdir(rel: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(rel: string, options: { readonly recursive: boolean }): Promise<void>;
  /** A symlink's target resolves inside the root. */
  linkInside(rel: string): Promise<boolean>;
}

export interface ProcessSpec {
  /** A shell command line. */
  readonly command: string;
  /** A directory inside the root (checked). */
  readonly cwd: string;
  /** The complete, scrubbed environment. */
  readonly env: Readonly<Record<string, string>>;
  readonly stdin?: string;
  /** Aborted on cancel, timeout or the output limit: the backend kills the whole process tree. */
  readonly signal: AbortSignal;
  readonly onOutput: (stream: 'stdout' | 'stderr', chunk: Uint8Array | string) => void;
}

export interface ProcessExit {
  readonly exitCode: number | null;
  readonly signal: string | null;
}

export interface HostProcesses {
  /** Resolves once the process (tree) has exited, also after an abort. */
  run(spec: ProcessSpec): Promise<ProcessExit>;
  /** Quotes one argument for this host's shell. */
  quote(argument: string): string;
  /**
   * The runner for LONG-LIVED children (`proc.spawn`), when the backend gives them a capped group of their own
   * (A2b.17: a VM or a dev server never in the engine's group); omitted: they run through `run` like any command.
   */
  readonly longLived?: HostProcesses | undefined;
}

export interface HostGit {
  status(signal: AbortSignal): Promise<GitStatusOutput>;
  diff(input: GitDiffInput, contextLines: number, signal: AbortSignal): Promise<GitDiffOutput>;
  commit(input: GitCommitInput, signal: AbortSignal): Promise<GitCommitOutput>;
  branches(signal: AbortSignal): Promise<GitBranchListOutput>;
  createBranch(input: GitBranchCreateInput, signal: AbortSignal): Promise<GitBranchOutput>;
  switchBranch(name: string, signal: AbortSignal): Promise<GitBranchOutput>;
  log(input: GitLogInput, limit: number, signal: AbortSignal): Promise<GitLogOutput>;
}

export interface TestCollectInput {
  readonly stdout: string;
  readonly exitCode: number | null;
  readonly termination: Termination;
  readonly durationMs: number;
  readonly cwd: string;
}

export interface TestCollectResult {
  readonly format: TestReportFormat;
  readonly suites: readonly TestSuite[];
}

/** How a host gets structured results out of a test command. */
export interface HostTestAdapter {
  /** The command `test.run` uses when the call names none (null: the call must name one). */
  readonly defaultCommand: string | null;
  collect(run: TestCollectInput, fs: HostFileSystem): Promise<TestCollectResult>;
}

export interface PtyProcess {
  readonly shell: string;
  onData(listener: (data: string) => void): void;
  onExit(listener: (exitCode: number | null) => void): void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

export interface PtySpawnSpec {
  readonly shell?: string;
  readonly cwd: string;
  readonly cols: number;
  readonly rows: number;
  readonly env: Readonly<Record<string, string>>;
}

/** Terminals: node-pty, portable-pty (Rust), the pipe fallback (../node/pty.ts) or the in-memory shell. */
export interface PtyAdapter {
  spawn(spec: PtySpawnSpec): PtyProcess;
}

/** The machine's processes for `proc.list` (read-only; a Node backend reads /proc, else parses `ps` and `ss`). */
export interface HostProcessList {
  list(input: { readonly port?: number; readonly name?: string }, signal: AbortSignal): Promise<ProcListOutput>;
}

/** The machine's numbers for `sys.stats` (a Node backend reads /proc or `os`; the in-memory host is scripted). */
export interface HostStats {
  read(signal: AbortSignal): Promise<SysStatsOutput>;
}

/**
 * Where checkpoints are kept. Without one, the host keeps them in memory for its own lifetime. The Node backend's
 * git store (../node/checkpoints.ts) keeps each as a commit of the WHOLE tree under the hidden ref
 * `refs/cuck/checkpoints/<session>/<n>`, never on a branch: rewind restores from it, and a test snapshot checks it out.
 * The dispatcher computes the manifest (which files, whether each existed, their etags); the store keeps it with the
 * snapshot and writes the files back.
 */
export interface HostCheckpoints {
  create(
    manifest: {
      readonly label: string;
      readonly createdAt: number;
      readonly files: readonly CheckpointFile[];
    },
    signal: AbortSignal,
  ): Promise<Checkpoint>;
  get(checkpointId: string, signal: AbortSignal): Promise<Checkpoint | null>;
  /** Oldest first. */
  list(signal: AbortSignal): Promise<readonly Checkpoint[]>;
  /** Writes `paths` (files that existed then) back as they were in the checkpoint. */
  restore(checkpointId: string, paths: readonly string[], signal: AbortSignal): Promise<void>;
}

export interface HostBackend {
  readonly fs: HostFileSystem;
  /** Without one: checkpoints in memory (the host's lifetime). */
  readonly checkpoints?: HostCheckpoints;
  /** Without one: `cmd.run` and `test.run` are `unsupported`. */
  readonly processes?: HostProcesses;
  readonly git?: HostGit;
  readonly tests?: HostTestAdapter;
  readonly pty?: PtyAdapter;
  /** Without one: `sys.stats` is not announced. */
  readonly stats?: HostStats;
  /** Without one: `proc.list` is not announced. */
  readonly processList?: HostProcessList;
  /** Protocol 1.4 (A5.4): the project's language servers; without one (or with none configured) `lsp.*` is not announced. */
  readonly lsp?: HostLsp;
}

/** One call as the host receives it (over the wire or in process). */
export interface IncomingCall {
  readonly id: string;
  readonly tool: string;
  readonly input: unknown;
  readonly timeoutMs?: number;
}

export interface CallContext {
  /** Cancels the call. */
  readonly signal?: AbortSignal;
  /** Progress before the result (command output, test cases). */
  readonly onEvent?: (event: CallEvent) => void;
  /**
   * In process only, never from the wire: the caller already holds the user's consent for exactly this call (a
   * server applying the hunks the user accepted in its UI). Confinement and the deny list still apply.
   */
  readonly grant?: boolean;
  /**
   * In process only, never from the wire: the caller's own classifier proved this `cmd.run` only reads (the agent
   * runtime's planning policy, which this package cannot import), so plan mode lets it run. Ignored for every other
   * tool and mode; confinement and the deny list still apply.
   */
  readonly planSafe?: boolean;
}

/** A tool host, in process. The wire server (../wire/server.ts) exposes one over NDJSON or a WebSocket. */
export interface ToolHost {
  /** What the host's `hello` says (protocol version, tools, limits, mode). */
  hello(): Omit<HostHello, 'type'>;
  /** Never rejects: a failure is an `ok: false` result. */
  call(call: IncomingCall, context?: CallContext): Promise<ToolResult>;
  /** Terminal output and exit. Returns the unsubscribe function. */
  subscribe(listener: (event: HostEvent) => void): () => void;
  readonly permissions: PermissionGate;
  readonly audit: MemoryAuditLog;
  /** Stops every call and terminal. */
  dispose(): Promise<void>;
}
