/**
 * The tools of protocol v1 (1.0 to 1.2): their names, inputs and outputs. Conventions every tool follows:
 *
 *  - **Paths** are relative to the project root, with `/` separators (`src/math.ts`). An absolute path is accepted
 *    only when it lies inside the root (the host maps it to the relative one); `..` that leaves the root, an
 *    absolute path elsewhere and a symlink that resolves outside the root fail with `outside_root`. Outputs always
 *    use root-relative paths. `.git/` is off-limits to the file tools (`protected_path`): use the git tools.
 *  - **Text** is UTF-8 (a UTF-8 BOM is kept), or UTF-16 LE/BE when the file starts with that BOM. Reads return
 *    text with `\n` line endings and report the file's own (`lineEnding`); writes and edits put the file's own
 *    line ending back (a new file gets `\n` unless `lineEnding` says otherwise). A file with a NUL byte in its
 *    first 8 KiB, or that does not decode, is binary: text tools refuse it (`binary_file`); `fs.read` with
 *    `encoding: 'base64'` returns its bytes.
 *  - **Etags** are `sha256:<hex>` of the file's raw bytes. `fs.write` and `fs.edit` take the etag the caller read
 *    (`baseEtag`) and fail with `conflict` when the file changed since.
 *  - **Sizes** are bytes; every limit is in `HostLimits` (./limits.ts) and announced in the host's `hello`.
 */
import type { ToolError } from './errors.ts';
import type { CapabilityReport, IdleReport } from './machine.ts';
import type { LspToolSignatures } from './lsp.ts';

/** Every tool of v1, by group. A host announces the ones it runs in `hello.tools`. */
export const TOOL_NAMES = [
  'fs.read',
  'fs.write',
  'fs.edit',
  'fs.list',
  'fs.glob',
  'fs.grep',
  'fs.stat',
  'fs.move',
  'fs.delete',
  'cmd.run',
  'pty.open',
  'pty.input',
  'pty.resize',
  'pty.close',
  'git.status',
  'git.diff',
  'git.commit',
  'git.branch.list',
  'git.branch.create',
  'git.branch.switch',
  'git.log',
  'test.run',
  'checkpoint.create',
  'checkpoint.restore',
  'checkpoint.list',
  'sys.stats',
  // protocol 1.2
  'proc.spawn',
  'proc.read',
  'proc.kill',
  'fs.readImage',
  // read-only process and port listing (announced only by a host that can read the machine's processes)
  'proc.list',
  // waits for a background process to exit or print a line (announced with proc.spawn)
  'proc.wait',
  // protocol 1.4 (A5.4, ./lsp.ts)
  'lsp.definition',
  'lsp.references',
  'lsp.hover',
  'lsp.symbols',
  'lsp.diagnostics',
] as const;

/**
 * The tools protocol 1.2 added. A 1.2 host announces the ones it runs in `hello.tools` and answers `unsupported` for
 * the rest; a client never calls one its host did not announce.
 */
export const TOOLS_ADDED_IN_1_2 = [
  'proc.spawn',
  'proc.read',
  'proc.kill',
  'fs.readImage',
] as const satisfies readonly (typeof TOOL_NAMES)[number][];

/**
 * The tools protocol 1.4 added: the language-server tools (./lsp.ts). A host announces them only when it has a
 * language server configured, and answers `unsupported` otherwise.
 */
export const TOOLS_ADDED_IN_1_4 = [
  'lsp.definition',
  'lsp.references',
  'lsp.hover',
  'lsp.symbols',
  'lsp.diagnostics',
] as const satisfies readonly (typeof TOOL_NAMES)[number][];

export type ToolName = (typeof TOOL_NAMES)[number];

export function isToolName(value: unknown): value is ToolName {
  return typeof value === 'string' && (TOOL_NAMES as readonly string[]).includes(value);
}

/**
 * What a tool does, for the permission gate (./permissions.ts):
 *  - `read`: looks only (files, git state, checkpoints list);
 *  - `edit`: changes files in the project (including restoring a checkpoint);
 *  - `execute`: runs a program (commands, tests, a terminal);
 *  - `vcs`: changes the repository (commit, branches);
 *  - `session`: acts inside something already allowed (typing into an open terminal, closing it).
 */
export type ToolCategory = 'read' | 'edit' | 'execute' | 'vcs' | 'session';

export const TOOL_CATEGORIES = {
  'fs.read': 'read',
  'fs.write': 'edit',
  'fs.edit': 'edit',
  'fs.list': 'read',
  'fs.glob': 'read',
  'fs.grep': 'read',
  'fs.stat': 'read',
  'fs.move': 'edit',
  'fs.delete': 'edit',
  'cmd.run': 'execute',
  'pty.open': 'execute',
  'pty.input': 'session',
  'pty.resize': 'session',
  'pty.close': 'session',
  'git.status': 'read',
  'git.diff': 'read',
  'git.commit': 'vcs',
  'git.branch.list': 'read',
  'git.branch.create': 'vcs',
  'git.branch.switch': 'vcs',
  'git.log': 'read',
  'test.run': 'execute',
  'checkpoint.create': 'read',
  'checkpoint.restore': 'edit',
  'checkpoint.list': 'read',
  'sys.stats': 'read',
  'proc.spawn': 'execute',
  'proc.read': 'read',
  'proc.kill': 'session',
  'proc.list': 'read',
  'proc.wait': 'read',
  'fs.readImage': 'read',
  'lsp.definition': 'read',
  'lsp.references': 'read',
  'lsp.hover': 'read',
  'lsp.symbols': 'read',
  'lsp.diagnostics': 'read',
} as const satisfies Readonly<Record<ToolName, ToolCategory>>;

// ── files ─────────────────────────────────────────────────────────────────────────────────────────────

export type TextEncodingName = 'utf-8' | 'utf-8-bom' | 'utf-16le' | 'utf-16be';
export type LineEnding = 'lf' | 'crlf';
/** What a file uses: `mixed` when both occur, `none` when it has no line break. */
export type DetectedLineEnding = LineEnding | 'mixed' | 'none';

export interface FsReadInput {
  readonly path: string;
  /** First line to return, 1-based (default 1). */
  readonly offset?: number;
  /** How many lines (default: to the end, within `maxReadBytes`). */
  readonly limit?: number;
  /** `base64` returns the raw bytes (binary files too), within `maxReadBytes`. Default `text`. */
  readonly encoding?: 'text' | 'base64';
  /**
   * With `base64` only: return just `byteLength` bytes from this byte offset (so a file over `maxReadBytes` is read
   * in parts; `size` stays the whole file's). `etag` is then the returned bytes'. Needs `byteLength`.
   */
  readonly byteOffset?: number;
  /** With `byteOffset`: how many bytes (at most `maxReadBytes`). */
  readonly byteLength?: number;
}

export interface FsReadOutput {
  readonly path: string;
  /** The lines asked for, joined with `\n` (text), or the bytes (base64). */
  readonly content: string;
  readonly etag: string;
  readonly size: number;
  readonly binary: boolean;
  /** Text files only (null for base64 reads of binary files). */
  readonly encoding: TextEncodingName | null;
  readonly lineEnding: DetectedLineEnding | null;
  /** Lines in the whole file (0 for binary). */
  readonly totalLines: number;
  /** The range returned, 1-based and inclusive (0 and 0 for an empty file or a base64 read). */
  readonly startLine: number;
  readonly endLine: number;
  /** The range was cut short by `maxReadBytes`. */
  readonly truncated: boolean;
}

export interface FsWriteInput {
  readonly path: string;
  /** The whole new content, `\n` line endings (converted to the file's). */
  readonly content: string;
  /** The etag read before; `null` = the file must not exist yet; absent = write whatever is there. */
  readonly baseEtag?: string | null;
  /** Default: the existing file's, else `utf-8`. */
  readonly encoding?: TextEncodingName;
  /** Default: the existing file's, else `lf`. */
  readonly lineEnding?: LineEnding;
  /** Create missing parent directories (default true). */
  readonly createDirs?: boolean;
}

export interface FsWriteOutput {
  readonly path: string;
  readonly etag: string;
  readonly size: number;
  readonly created: boolean;
  /**
   * Set by a host that puts the write up for the person's review (the engine's per-hunk review) when not all of it
   * was accepted, or a hunk carries the person's note: what was and was not written, for the agent.
   */
  readonly review?: string;
}

/** Replace `oldText` (exactly once, or everywhere with `replaceAll`) by `newText`. */
export interface TextEdit {
  readonly oldText: string;
  readonly newText: string;
  readonly replaceAll?: boolean;
}

export interface FsEditInput {
  readonly path: string;
  /** Required: an edit is always against the content the caller read. */
  readonly baseEtag: string;
  /** Applied in order (each on the result of the previous). Exactly one of `edits` and `patch`. */
  readonly edits?: readonly TextEdit[];
  /** A unified diff of this one file (`@@ -a,b +c,d @@` hunks; `---`/`+++` headers optional). No fuzz. */
  readonly patch?: string;
}

/** One hunk of a unified diff. `lines` keep their prefix: ` ` context, `-` removed, `+` added. */
export interface DiffHunk {
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
  readonly lines: readonly string[];
}

export interface FsEditOutput {
  readonly path: string;
  readonly etag: string;
  readonly size: number;
  /** What changed, as hunks (3 lines of context). */
  readonly hunks: readonly DiffHunk[];
  /** As `FsWriteOutput.review`: what the person's review of this edit left out, for the agent. */
  readonly review?: string;
}

export type FsEntryKind = 'file' | 'dir' | 'symlink' | 'other';

export interface FsEntry {
  readonly name: string;
  readonly path: string;
  readonly kind: FsEntryKind;
  /** Files: bytes; others: 0. */
  readonly size: number;
  /** Milliseconds since the epoch (0 when the host has no clock for it). */
  readonly mtimeMs: number;
  /** Symlinks: where it points resolves outside the root (it can be listed, never followed). */
  readonly outsideRoot?: boolean;
}

export interface FsListInput {
  /** Default `.` (the root). */
  readonly path?: string;
  /** 1 = the directory's own entries (default); up to 5 walks deeper. Directories before files, by name. */
  readonly depth?: number;
  /** Dotfiles and dot-directories (default true; `.git` is never listed). */
  readonly includeHidden?: boolean;
  /** Skip what .gitignore ignores (default false: a file tree shows everything). */
  readonly respectGitignore?: boolean;
}

export interface FsListOutput {
  readonly path: string;
  readonly entries: readonly FsEntry[];
  /** More than `maxListEntries`. */
  readonly truncated: boolean;
}

export interface FsGlobInput {
  /** `**` any directories, `*` within a segment, `?`, `[abc]`, `{a,b}`. Matched against root-relative paths. */
  readonly pattern: string;
  /** Search below this directory (default the root); the pattern is relative to it. */
  readonly path?: string;
  readonly includeHidden?: boolean;
  /** Default true. */
  readonly respectGitignore?: boolean;
  /** Default and maximum: `maxGlobResults`. */
  readonly limit?: number;
}

export interface FsGlobOutput {
  /** Files only, sorted. */
  readonly paths: readonly string[];
  readonly truncated: boolean;
}

/**
 * ripgrep's defaults: .gitignore respected, hidden and binary files skipped, symlinked directories not followed.
 * `pattern` is a regular expression in the subset JavaScript and Rust's `regex` crate share (no look-around, no
 * backreferences); with `literal` it is plain text.
 */
export interface FsGrepInput {
  readonly pattern: string;
  /** A file or directory to search (default the root). */
  readonly path?: string;
  /** Only files whose root-relative path matches this glob (`**\/*.ts`). */
  readonly glob?: string;
  readonly ignoreCase?: boolean;
  readonly literal?: boolean;
  /** Lines of context before and after each match (0–10, default 0). */
  readonly context?: number;
  /** `matches` (default): each matching line; `files`: the files with a match; `count`: matches per file. */
  readonly outputMode?: 'matches' | 'files' | 'count';
  readonly includeHidden?: boolean;
  /** Default and maximum: `maxGrepResults`. */
  readonly limit?: number;
}

export interface GrepMatch {
  readonly path: string;
  /** 1-based. */
  readonly line: number;
  /** 1-based, in UTF-16 code units (what JS strings and LSP use). */
  readonly column: number;
  /** The line, cut at 500 characters. */
  readonly text: string;
  readonly before?: readonly string[];
  readonly after?: readonly string[];
}

export interface FsGrepOutput {
  readonly matches: readonly GrepMatch[];
  readonly files: readonly string[];
  readonly counts: readonly { readonly path: string; readonly count: number }[];
  readonly filesSearched: number;
  readonly truncated: boolean;
}

export interface FsStatInput {
  readonly path: string;
}

export interface FsStatOutput {
  readonly path: string;
  readonly kind: FsEntryKind;
  readonly size: number;
  readonly mtimeMs: number;
  /** Files only. */
  readonly etag: string | null;
  readonly binary: boolean | null;
}

export interface FsMoveInput {
  readonly from: string;
  readonly to: string;
  /** Replace an existing `to` (default false: `already_exists`). */
  readonly overwrite?: boolean;
}

export interface FsMoveOutput {
  readonly from: string;
  readonly to: string;
}

export interface FsDeleteInput {
  readonly path: string;
  /** Needed for a non-empty directory. */
  readonly recursive?: boolean;
}

export interface FsDeleteOutput {
  readonly path: string;
  readonly kind: FsEntryKind;
}

// ── commands and terminals ────────────────────────────────────────────────────────────────────────────

export interface CmdRunInput {
  /** A shell command line (`/bin/sh -c` on POSIX, `cmd.exe /d /s /c` on Windows). */
  readonly command: string;
  /** A directory inside the root (default the root). */
  readonly cwd?: string;
  /** Default `defaultCommandTimeoutMs`; at most `maxCommandTimeoutMs`. */
  readonly timeoutMs?: number;
  /** Added to the scrubbed environment (names that look like secrets are dropped unless the host allows them). */
  readonly env?: Readonly<Record<string, string>>;
  readonly stdin?: string;
}

/** How a command ended: on its own, or stopped by the host. */
export type Termination = 'exit' | 'timeout' | 'cancelled' | 'output_limit';

/**
 * A command's result. Stopped commands still succeed as calls (their output so far matters): `termination` says
 * why it ended. Output is decoded as UTF-8 (invalid bytes become U+FFFD) and capped at `maxOutputBytes` together.
 */
export interface CmdRunOutput {
  /** Null when it was killed. */
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly termination: Termination;
  readonly stdout: string;
  readonly stderr: string;
  /** Output beyond `maxOutputBytes` was dropped (and the command stopped: `termination: 'output_limit'`). */
  readonly truncated: boolean;
  readonly durationMs: number;
}

export interface PtyOpenInput {
  readonly cols: number;
  readonly rows: number;
  readonly cwd?: string;
  /** Default: the user's login shell (host config). */
  readonly shell?: string;
  readonly env?: Readonly<Record<string, string>>;
}

export interface PtyOpenOutput {
  readonly ptyId: string;
  readonly shell: string;
}

export interface PtyInputInput {
  readonly ptyId: string;
  readonly data: string;
}

export interface PtyResizeInput {
  readonly ptyId: string;
  readonly cols: number;
  readonly rows: number;
}

export interface PtyCloseInput {
  readonly ptyId: string;
}

export interface PtyCloseOutput {
  readonly ptyId: string;
  readonly exitCode: number | null;
}

// ── git ───────────────────────────────────────────────────────────────────────────────────────────────

export type GitFileState =
  'unmodified' | 'modified' | 'added' | 'deleted' | 'renamed' | 'copied' | 'untracked' | 'ignored' | 'conflicted';

export interface GitStatusFile {
  readonly path: string;
  /** Renames and copies. */
  readonly oldPath?: string;
  /** Staged state. */
  readonly index: GitFileState;
  /** Working-tree state. */
  readonly worktree: GitFileState;
}

export interface GitStatusOutput {
  /** Null on a detached HEAD. */
  readonly branch: string | null;
  /** Null before the first commit. */
  readonly head: string | null;
  readonly upstream: string | null;
  readonly ahead: number;
  readonly behind: number;
  readonly files: readonly GitStatusFile[];
  readonly clean: boolean;
}

export interface GitDiffInput {
  /** Only this file or directory. */
  readonly path?: string;
  /** The index against HEAD (default: the working tree against the index, untracked files included as added). */
  readonly staged?: boolean;
  /** Compare the working tree with this commit or branch instead. */
  readonly base?: string;
  /** Default 3 (0–20). */
  readonly contextLines?: number;
}

export type GitDiffFileStatus = 'added' | 'modified' | 'deleted' | 'renamed';

export interface GitDiffFile {
  readonly path: string;
  readonly oldPath?: string;
  readonly status: GitDiffFileStatus;
  readonly binary: boolean;
  readonly hunks: readonly DiffHunk[];
}

export interface GitDiffOutput {
  readonly files: readonly GitDiffFile[];
  /** More than `maxOutputBytes` of diff. */
  readonly truncated: boolean;
}

export interface GitCommitInput {
  readonly message: string;
  /** Stage exactly these first (default: every change, untracked files included). */
  readonly paths?: readonly string[];
  readonly allowEmpty?: boolean;
}

export interface GitCommit {
  readonly sha: string;
  readonly shortSha: string;
  /** The first line. */
  readonly subject: string;
  readonly body: string;
  readonly author: string;
  readonly date: string;
}

export interface GitCommitOutput {
  readonly commit: GitCommit;
  readonly branch: string | null;
}

export interface GitBranch {
  readonly name: string;
  readonly current: boolean;
  readonly head: string;
}

export interface GitBranchListOutput {
  readonly current: string | null;
  readonly branches: readonly GitBranch[];
}

export interface GitBranchCreateInput {
  readonly name: string;
  /** Default HEAD. */
  readonly from?: string;
  /** Switch to it (default false). */
  readonly switch?: boolean;
}

export interface GitBranchSwitchInput {
  readonly name: string;
}

export interface GitBranchOutput {
  readonly name: string;
  readonly head: string;
  readonly current: boolean;
}

export interface GitLogInput {
  /** Default 20, at most 200. */
  readonly limit?: number;
  readonly path?: string;
  /** Default HEAD. */
  readonly ref?: string;
}

export interface GitLogOutput {
  /** Newest first. */
  readonly commits: readonly GitCommit[];
}

// ── tests ─────────────────────────────────────────────────────────────────────────────────────────────

export interface TestRunInput {
  /** Default: the host's configured test command. */
  readonly command?: string;
  /** Appended to the command as one shell-quoted argument (a name filter or a file). */
  readonly filter?: string;
  readonly cwd?: string;
  /** Default `defaultTestTimeoutMs`. */
  readonly timeoutMs?: number;
}

export type TestCaseStatus = 'passed' | 'failed' | 'skipped' | 'todo';
export type TestRunStatus = 'passed' | 'failed' | 'error' | 'cancelled' | 'timed_out';

export interface TestLocation {
  readonly path: string;
  readonly line: number;
  readonly column?: number;
}

export interface TestFailure {
  readonly message: string;
  /** Capped at 4 KiB. */
  readonly stack?: string;
  readonly expected?: string;
  readonly actual?: string;
  readonly location?: TestLocation;
}

export interface TestCase {
  readonly name: string;
  /** Suite names and the case name joined with ` › `. */
  readonly fullName: string;
  readonly status: TestCaseStatus;
  readonly durationMs: number;
  readonly file?: string;
  readonly failure?: TestFailure;
}

export interface TestSuite {
  readonly name: string;
  readonly file?: string;
  readonly cases: readonly TestCase[];
}

export interface TestSummary {
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly durationMs: number;
}

/** Where the structured results came from: a JUnit XML report, TAP output, the host's own runner, or none. */
export type TestReportFormat = 'junit' | 'tap' | 'native' | 'none';

export interface TestRunOutput {
  readonly status: TestRunStatus;
  readonly summary: TestSummary;
  readonly suites: readonly TestSuite[];
  readonly format: TestReportFormat;
  readonly exitCode: number | null;
  /** The runner's output, capped (the tail is kept). */
  readonly output: string;
}

// ── checkpoints ───────────────────────────────────────────────────────────────────────────────────────

/**
 * A snapshot of the files the host changed this session (plus `paths`): restoring it puts their content back and
 * deletes the ones that did not exist. Command side effects are not captured.
 */
export interface CheckpointCreateInput {
  readonly label?: string;
  /** More files to include besides the ones changed this session. */
  readonly paths?: readonly string[];
}

export interface CheckpointFile {
  readonly path: string;
  /** False: restoring deletes it. */
  readonly existed: boolean;
  readonly etag: string | null;
}

export interface Checkpoint {
  readonly checkpointId: string;
  readonly label: string;
  /** Milliseconds since the epoch. */
  readonly createdAt: number;
  readonly files: readonly CheckpointFile[];
}

export interface CheckpointRestoreInput {
  readonly checkpointId: string;
}

export interface CheckpointRestoreOutput {
  readonly checkpointId: string;
  readonly restored: readonly string[];
  readonly deleted: readonly string[];
}

export interface CheckpointListOutput {
  /** Oldest first. */
  readonly checkpoints: readonly Checkpoint[];
}

// ── machine stats ─────────────────────────────────────────────────────────────────────────────────────

/** `linux`, `macos`, `windows`, or the host's own name for another system. */
export type SysPlatform = 'linux' | 'macos' | 'windows' | (string & {});

/** What the machine is doing now: the numbers the fleet board shows (added in protocol 1.1). */
export interface SysStatsOutput {
  readonly platform: SysPlatform;
  readonly cpu: {
    /** Logical processors. */
    readonly cores: number;
    /** Busy share of all cores over a short window (about 100 ms) around the call, 0 to 100. Null when the host cannot measure it. */
    readonly usagePercent: number | null;
    /** The 1, 5 and 15 minute load averages; null on a system that has none (Windows). */
    readonly load1: number | null;
    readonly load5: number | null;
    readonly load15: number | null;
  };
  readonly memory: {
    readonly totalBytes: number;
    /** What programs can still get without swapping (Linux: MemAvailable); never above `totalBytes`. */
    readonly availableBytes: number;
  };
  /** The disk the project root is on; null when the host cannot ask. */
  readonly disk: { readonly totalBytes: number; readonly freeBytes: number } | null;
  readonly uptimeSeconds: number;
  /** Milliseconds since the epoch when it was read. */
  readonly sampledAt: number;
  /** Protocol 1.2: how firmly this machine can cap a job (see EnforcementReport); absent = not probed. */
  readonly enforcement?: EnforcementReport;
  /** Protocol 1.3: the person-away signals, read now (machine.ts `IdleReport`); absent = not reported. */
  readonly idle?: IdleReport;
  /** Protocol 1.3: the hardware and system (machine.ts `CapabilityReport`); absent = not reported. */
  readonly capabilities?: CapabilityReport;
}

// ── background processes (protocol 1.2) ─────────────────────────────────────────────────────────────

/**
 * Starts a command that keeps running after the call returns (a dev server, a watcher, a long build). Its output is
 * kept by the host in a ring of `maxOutputBytes`, read back with `proc.read` by byte offset, so a reader that comes
 * back later (another turn, a reattached client) sees what it missed. Same environment and deny rules as `cmd.run`.
 */
export interface ProcSpawnInput {
  readonly command: string;
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  /** A label the agent and the person see ("vite dev server"); default: the command's first word. */
  readonly label?: string;
}

export interface ProcSpawnOutput {
  readonly procId: string;
  /** The OS process id, when the host has one to show (null in the memory host). */
  readonly pid: number | null;
  readonly startedAt: number;
}

export interface ProcReadInput {
  readonly procId: string;
  /** Byte offset into the process's combined output (0 = from the start of what is still kept). */
  readonly offset?: number;
  /** At most this many bytes (default and maximum: `maxReadBytes`). */
  readonly limit?: number;
}

export type ProcState = 'running' | 'exited' | 'killed';

export interface ProcReadOutput {
  readonly procId: string;
  /** stdout and stderr interleaved as they arrived, UTF-8. */
  readonly data: string;
  /** Where `data` starts. Larger than the offset asked for when the ring dropped older output (`dropped` > 0). */
  readonly offset: number;
  /** Pass as `offset` to read on from here. */
  readonly nextOffset: number;
  /** Bytes between the offset asked for and `offset` that are gone. */
  readonly dropped: number;
  readonly state: ProcState;
  readonly exitCode: number | null;
}

export interface ProcKillInput {
  readonly procId: string;
  /** Kill the whole process tree (its children too), not only the process itself. Default true. */
  readonly tree?: boolean;
  /** Default `SIGTERM` then `SIGKILL` after a grace period; `kill` goes straight to the hard stop. */
  readonly signal?: 'term' | 'kill';
}

export interface ProcKillOutput {
  readonly procId: string;
  readonly state: Exclude<ProcState, 'running'>;
  readonly exitCode: number | null;
}

/** Lists the machine's processes, read-only: optionally only those listening on a port or whose command contains a name. */
export interface ProcListInput {
  readonly port?: number;
  readonly name?: string;
}

export interface ProcListEntry {
  readonly pid: number;
  readonly command: string;
  /** TCP ports this process listens on (empty when none or when the host cannot tell). */
  readonly ports: readonly number[];
}

export interface ProcListOutput {
  readonly processes: readonly ProcListEntry[];
  /** True when more matched than the cap of entries returned. */
  readonly truncated: boolean;
}

/** The longest one `proc.wait` blocks (below every transport's own call timeout: a client's is 10 minutes). */
export const MAX_PROC_WAIT_MS = 300_000;
/** How long `proc.wait` blocks when the call names no timeout. */
export const DEFAULT_PROC_WAIT_MS = 120_000;

/**
 * Blocks until a background process exits, OR a line of its output matches `until`, OR `timeoutMs` passes, whichever
 * is first; woken by the process's own output and exit, never by a timer that looks again.
 */
export interface ProcWaitInput {
  readonly procId: string;
  /** A regular expression (JavaScript syntax) tested on each line of output; absent: wait for the exit only. */
  readonly until?: string;
  /** Look for `until` from this byte offset (default 0: everything still kept, so a line printed already counts). */
  readonly offset?: number;
  /** Default `DEFAULT_PROC_WAIT_MS`, at most `MAX_PROC_WAIT_MS`. */
  readonly timeoutMs?: number;
}

export interface ProcWaitOutput {
  readonly procId: string;
  /** Why it returned: the process ended (`exited`, also when killed), a line matched, or the time ran out. */
  readonly reason: 'exited' | 'matched' | 'timeout';
  readonly state: ProcState;
  readonly exitCode: number | null;
  /** The line that matched `until` (capped), or null. */
  readonly matched: string | null;
  /** Pass as `offset` (to `proc.read` or another `proc.wait`): just past the matched line, else the end of the output. */
  readonly nextOffset: number;
  /** The last lines of output (at most about 2,000 characters). */
  readonly tail: string;
  readonly waitedMs: number;
}

// ── images (protocol 1.2) ─────────────────────────────────────────────────────────────────────────────

export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

/** Reads an image for a model to look at: its bytes (base64), media type and size, scaled down when asked. */
export interface FsReadImageInput {
  readonly path: string;
  /** The longest edge in pixels the caller wants; the host scales down (never up) when it can. */
  readonly maxEdge?: number;
}

export interface FsReadImageOutput {
  readonly path: string;
  readonly mediaType: ImageMediaType;
  /** Base64 of the (possibly scaled) image, within `maxReadBytes`. */
  readonly data: string;
  readonly width: number | null;
  readonly height: number | null;
  /** The bytes on disk (before any scaling). */
  readonly size: number;
  readonly etag: string;
  readonly scaled: boolean;
}

// ── enforcement (protocol 1.2) ───────────────────────────────────────────────────────────────────────

/** The resources a host may cap per job (§ Resource reservations › Enforcement). */
export const ENFORCED_RESOURCES = ['memory', 'cpu', 'pids', 'gpu'] as const;
export type EnforcedResource = (typeof ENFORCED_RESOURCES)[number];

/**
 * How firmly a host can hold a job to a reservation, per resource: `hard` = the kernel enforces it (a cgroup scope,
 * a Windows Job Object), `weak` = best effort (`prlimit`, polling), `none` = not at all on this machine (no GPU, no
 * mechanism). Absent from a 1.1 host's `hello` and from a 1.2 host that has not probed yet: read that as unknown and
 * place work as on a `weak` machine.
 */
export type EnforcementLevel = 'hard' | 'weak' | 'none';

export type EnforcementReport = Readonly<Record<EnforcedResource, EnforcementLevel>>;

// ── the map ───────────────────────────────────────────────────────────────────────────────────────────

type Empty = Readonly<Record<string, never>>;

/** Each tool's input and output. */
export interface ToolSignatures extends LspToolSignatures {
  readonly 'fs.read': { readonly input: FsReadInput; readonly output: FsReadOutput };
  readonly 'fs.write': { readonly input: FsWriteInput; readonly output: FsWriteOutput };
  readonly 'fs.edit': { readonly input: FsEditInput; readonly output: FsEditOutput };
  readonly 'fs.list': { readonly input: FsListInput; readonly output: FsListOutput };
  readonly 'fs.glob': { readonly input: FsGlobInput; readonly output: FsGlobOutput };
  readonly 'fs.grep': { readonly input: FsGrepInput; readonly output: FsGrepOutput };
  readonly 'fs.stat': { readonly input: FsStatInput; readonly output: FsStatOutput };
  readonly 'fs.move': { readonly input: FsMoveInput; readonly output: FsMoveOutput };
  readonly 'fs.delete': { readonly input: FsDeleteInput; readonly output: FsDeleteOutput };
  readonly 'cmd.run': { readonly input: CmdRunInput; readonly output: CmdRunOutput };
  readonly 'pty.open': { readonly input: PtyOpenInput; readonly output: PtyOpenOutput };
  readonly 'pty.input': { readonly input: PtyInputInput; readonly output: Empty };
  readonly 'pty.resize': { readonly input: PtyResizeInput; readonly output: Empty };
  readonly 'pty.close': { readonly input: PtyCloseInput; readonly output: PtyCloseOutput };
  readonly 'git.status': { readonly input: Empty; readonly output: GitStatusOutput };
  readonly 'git.diff': { readonly input: GitDiffInput; readonly output: GitDiffOutput };
  readonly 'git.commit': { readonly input: GitCommitInput; readonly output: GitCommitOutput };
  readonly 'git.branch.list': { readonly input: Empty; readonly output: GitBranchListOutput };
  readonly 'git.branch.create': { readonly input: GitBranchCreateInput; readonly output: GitBranchOutput };
  readonly 'git.branch.switch': { readonly input: GitBranchSwitchInput; readonly output: GitBranchOutput };
  readonly 'git.log': { readonly input: GitLogInput; readonly output: GitLogOutput };
  readonly 'test.run': { readonly input: TestRunInput; readonly output: TestRunOutput };
  readonly 'checkpoint.create': { readonly input: CheckpointCreateInput; readonly output: Checkpoint };
  readonly 'checkpoint.restore': { readonly input: CheckpointRestoreInput; readonly output: CheckpointRestoreOutput };
  readonly 'checkpoint.list': { readonly input: Empty; readonly output: CheckpointListOutput };
  readonly 'sys.stats': { readonly input: Empty; readonly output: SysStatsOutput };
  readonly 'proc.spawn': { readonly input: ProcSpawnInput; readonly output: ProcSpawnOutput };
  readonly 'proc.read': { readonly input: ProcReadInput; readonly output: ProcReadOutput };
  readonly 'proc.kill': { readonly input: ProcKillInput; readonly output: ProcKillOutput };
  readonly 'proc.list': { readonly input: ProcListInput; readonly output: ProcListOutput };
  readonly 'proc.wait': { readonly input: ProcWaitInput; readonly output: ProcWaitOutput };
  readonly 'fs.readImage': { readonly input: FsReadImageInput; readonly output: FsReadImageOutput };
}

export type ToolInput<T extends ToolName> = ToolSignatures[T]['input'];
export type ToolOutput<T extends ToolName> = ToolSignatures[T]['output'];

/** One call: which tool, with what. `id` is the caller's (unique among its calls in flight). */
export type ToolCall = {
  readonly [T in ToolName]: { readonly id: string; readonly tool: T; readonly input: ToolInput<T> };
}[ToolName];

export type ToolCallOf<T extends ToolName> = Extract<ToolCall, { readonly tool: T }>;

export type ToolResult<T extends ToolName = ToolName> =
  { readonly ok: true; readonly output: ToolOutput<T> } | { readonly ok: false; readonly error: ToolError };

/** Progress a call reports before its result (commands and tests). */
export type CallEvent =
  | { readonly kind: 'output'; readonly stream: 'stdout' | 'stderr'; readonly data: string }
  | { readonly kind: 'test.case'; readonly case: TestCase };

/** What a host pushes without a call: terminal output and exit. */
export type HostEvent =
  | { readonly kind: 'pty.output'; readonly ptyId: string; readonly data: string }
  | { readonly kind: 'pty.exit'; readonly ptyId: string; readonly exitCode: number | null };
