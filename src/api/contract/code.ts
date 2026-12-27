/**
 * Code: the coding workspace's API — projects, the file tree, files with etags, search, git, terminals, test runs,
 * language intelligence and coding-agent sessions. Architecture ("remote model, local tools"), the tool-host
 * protocol and the security model: docs/coding-architecture.md.
 *
 * A project is a root plus settings plus a permission mode. Its files live where its TOOL HOST runs: the server's
 * sandbox (these REST endpoints read and write them there), or the user's machine (`toolHost: 'client'` sessions:
 * the CLI or the desktop app's local mode run the tools and post the results back). An agent session streams its
 * replies like chat (`sendCodeMessage` answers `text/event-stream` with the same StreamEvents) whose parts include
 * the agent parts (./agent-parts.ts); a client-hosted session's stream also carries `tool.request` events.
 *
 * Live data rides the realtime connection (./realtime.ts): terminal and command output (`code.output`,
 * `code.exit`), test progress (`code.test`), diagnostics and language-server answers (`code.diagnostics`,
 * `code.lsp.response`), file changes and session state; the client sends terminal input and language-server
 * requests as realtime actions.
 */
import type { CodeProjectEgress, CodeProjectNetwork } from './code-egress.ts';
import type { CodeProjectDataTrail, UpdateGovernanceBlocksRequest } from './data-trail.ts';
import type { LicenceClass, ScanAction } from './governance.ts';
import type {
  ChatHarnessId,
  ChatHarnessModel,
  ExternalChatHarnessId,
  RegisteredChatHarnessId,
} from './chat-harnesses.ts';
import type { Cursor, CursorPage, Id, IsoTimestamp, PageQuery } from './common.ts';
import { defineApi, endpoint, type RequestOptions, type StreamHandle, type StreamOptions } from './define.ts';
import type { Message } from './messages.ts';
import type { SetMessageFeedbackRequest, SetMessageFeedbackResult } from './chat.ts';
import type { MessageCalls } from './message-calls.ts';
import type { ExternalEngineKind } from './runs.ts';
import type { SupervisorProtectionValues } from './supervisor-status.ts';
import type { ModelVendor } from './models.ts';
import type { SubagentList, SubagentNode } from './agents.ts';
import type {
  AgentPartAction,
  CheckpointPart,
  FileEditPart,
  HunkDecisionRequest,
  PermissionRequestPart,
  ReviewHunkPart,
  ReviewVerdictStatus,
} from './agent-parts.ts';
import type {
  GitBranchListOutput,
  GitBranchOutput,
  GitCommit,
  GitCommitOutput,
  GitDiffOutput,
  GitFileState,
  GitStatusOutput,
  PermissionDecision,
  PermissionMode,
  TestRunStatus,
  TestSuite,
  TestSummary,
  ToolErrorCode,
} from '../../../packages/tool-host/src/protocol/index.ts';

export type {
  GitBranch,
  GitBranchListOutput,
  GitBranchOutput,
  GitCommit,
  GitCommitOutput,
  GitDiffFile,
  GitDiffFileStatus,
  GitDiffOutput,
  GitFileState,
  GitStatusFile,
  GitStatusOutput,
  TestCase,
  TestCaseStatus,
  TestFailure,
  TestLocation,
  TestSuite,
  ToolErrorCode,
} from '../../../packages/tool-host/src/protocol/index.ts';

// ── projects ──────────────────────────────────────────────────────────────────────────────────────

/**
 * A project's own licence actions (2026-11-30: the licence check is set project by project): each class it
 * names does this in the project's safety scans (its import, its commits, a manual scan) instead of what the
 * organisation's safety policy says (`SafetyPolicy.licences`). A class it leaves out follows the organisation's.
 */
export type CodeProjectLicences = Partial<Readonly<Record<LicenceClass, ScanAction>>>;

/** The working policy a project picks (A4g.14). */
export type CodeTestPolicy = 'speed-first' | 'thorough';
export const CODE_TEST_POLICIES = ['speed-first', 'thorough'] as const satisfies readonly CodeTestPolicy[];

export interface CodeProjectSettings {
  /** What "run the tests" runs (null: the host's default). */
  readonly testCommand: string | null;
  /** Commands that run without asking (tool-host patterns: `pnpm test:*`). */
  readonly allowCommands: readonly string[];
  /** Commands refused in every mode, added to the host's deny list. */
  readonly denyCommands: readonly string[];
  /** Globs the file tools refuse besides `.git/` (e.g. `.env*`). */
  readonly protectedPaths: readonly string[];
  /**
   * Run the repository's git hooks when a commit is made for this project (the Code tab's commit, the agent's
   * `git.commit`). Default false: a hook is arbitrary code from the repository, so commits skip them (`--no-verify`)
   * unless the owner turns this on.
   */
  readonly runGitHooks: boolean;
  /**
   * How the project's work is tested (A4g.14, the working policy): `speed-first` (default) runs the touched files'
   * tests while changing and at merges, and everything heavy once at the gate; `thorough` runs the full set at every
   * merge. Every session's opening instructions say which, and `run_tests` follows it by itself.
   */
  readonly testPolicy: CodeTestPolicy;
  /** What the project's sandbox may reach (A4b.3; ./code-egress.ts). Default `off`: no network. */
  readonly network: CodeProjectNetwork;
  /** Hosts the sandbox may reach (`api.example.com`, `*.example.org`, optional `:port`; default ports 80 and 443). */
  readonly networkAllow: readonly string[];
  /** Hosts always refused, even when allowed or a registry. */
  readonly networkBlock: readonly string[];
  /**
   * Whether the agent's browser may GET a page's fonts and libraries from the page-asset hosts (`PAGE_ASSET_HOSTS`,
   * ./code-egress.ts) whatever `network` says. Default true; GET and HEAD only, through the egress proxy, logged.
   */
  readonly networkAssets: boolean;
  /**
   * Other projects this one is linked to (at most five ids, 2026-11-26): every reply of its sessions opens with what
   * they are and what is happening in them (their latest commits, their handoff's start), and the agent reads further
   * with the cross-project tools. Read with the person's own reach: one they cannot see is named, never read.
   */
  readonly relatedProjects: readonly Id[];
  /**
   * The model a subagent on this app's own agent runs on when the agent starting it names none (2026-11-29):
   * `start_subagent` with `harness: 'cuck-code'` and no `model`, and a session of this app's own agent starting one
   * with no model, entry or tier. A catalogue id (`openai/qwen3.8-27b`, from `GET /v1/models`); null: the app picks
   * (its routing ladder), as before. A Claude Code session's crew runs as Claude Code unless asked otherwise.
   */
  readonly defaultWorkerModel: string | null;
  /**
   * How many Frontier-tier model calls one session (its subagents included) may make before a Frontier worker is
   * stopped and a new one is refused (default 3, 0 to 100). Read at every reply, so raising it lets a worker stopped
   * on the cap go on. `start_subagent` says the calls used and left. Absent from an older engine: read it as 3.
   */
  readonly frontierCap?: number;
  /**
   * Gitignored files and folders (globs over the project's paths, e.g. `.env*`, `generated/client`) lent to each new lane
   * as links, and again at each sync, so a lane has what the project needs and git leaves out. Only paths git ignores
   * are lent, and none ever enters a lane's diff. Default `['.env*']`; absent from an older engine: read it so.
   */
  readonly laneSeedFiles?: readonly string[];
  /**
   * Every chat in its own lane (2026-11-30: no branches unless asked for): on, each chat's first turn works in a
   * lane of its own (a worktree on `session/<title>-<id>` from the folder's current branch) that keeps up with that
   * branch and merges itself back when a turn ends with committed work. Default false: every chat works in the
   * project's folder, and a lane is only for a chat the person asks it for (`openCodeSessionLane`)
   * (server/features/sessions/own-lane.ts).
   */
  readonly chatLanes: boolean;
  /**
   * The project's own licence actions over the organisation's safety policy (a class left out follows the
   * organisation's). Set by the project's managers in its settings, or by "Import anyway" on an import only its
   * licences blocked; no AI tool changes it. Default `{}`: every class follows the organisation's.
   */
  readonly licences: CodeProjectLicences;
}

/**
 * Who a project belongs to (A1.3): the whole server (server admins), an organisation (its members, by their role's
 * `projects.*` permissions) or one person (them; listed only in their Personal view). Fixed at creation. Any of the
 * three may be shared with people (src/api/contract/project-members.ts), and this app's admins reach every project.
 */
export type CodeProjectScope = 'server' | 'org' | 'personal';
export const CODE_PROJECT_SCOPES = ['server', 'org', 'personal'] as const satisfies readonly CodeProjectScope[];

/** Who a project belongs to, by name (accounts phase 3c): a personal project's person, an organisation's own. */
export interface CodeProjectOwner {
  /** The person's id (a personal project) or the organisation's (an organisation project). */
  readonly id: Id;
  /** The person's display name, or the organisation's name (data). */
  readonly name: string;
}

export interface CodeProject {
  readonly id: Id;
  readonly scope: CodeProjectScope;
  /**
   * Who it belongs to, for the chip on its card (accounts phase 3c): the person of a personal project, the
   * organisation of an organisation project (by `scope`); null for a server-wide one. The list answers it
   * (`listCodeProjects`, an admin's `scope=all` too); other answers may leave it out.
   */
  readonly owner?: CodeProjectOwner | null;
  readonly name: string;
  readonly description: string;
  /** The default mode of new agent sessions. */
  readonly permissionMode: PermissionMode;
  readonly settings: CodeProjectSettings;
  /** The checked-out branch (null: not a repository, or a detached HEAD). */
  readonly branch: string | null;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
  /** Null until opened (`getCodeProject` marks it). */
  readonly lastOpenedAt: IsoTimestamp | null;
}

/** Where a new project's files come from. */
export type CodeProjectSource =
  | { readonly kind: 'empty' }
  /** The server's sample project (a tiny TS library with a failing test). */
  | { readonly kind: 'sample' }
  /**
   * This app's own published source, with its history: a person's own version of it. The project is connected to the
   * online repository it came from (./online-repos.ts), so a later version can be merged into it.
   */
  | { readonly kind: 'appSource' }
  | { readonly kind: 'git'; readonly url: string; readonly branch?: string };

export interface CodeProjectSettingsPatch {
  readonly testCommand?: string | null;
  readonly allowCommands?: readonly string[];
  readonly denyCommands?: readonly string[];
  readonly protectedPaths?: readonly string[];
  readonly runGitHooks?: boolean;
  readonly testPolicy?: CodeTestPolicy;
  readonly network?: CodeProjectNetwork;
  readonly networkAllow?: readonly string[];
  readonly networkBlock?: readonly string[];
  readonly networkAssets?: boolean;
  readonly relatedProjects?: readonly Id[];
  readonly defaultWorkerModel?: string | null;
  readonly frontierCap?: number;
  readonly laneSeedFiles?: readonly string[];
  readonly chatLanes?: boolean;
  /** Replaces the whole map: a class left out follows the organisation's policy again. */
  readonly licences?: CodeProjectLicences;
}

/** `GET /v1/code/projects`: a page of the projects list. */
export interface ListCodeProjectsQuery extends PageQuery {
  /**
   * Absent: the current view's projects (2026-12-04): in the Personal view the person's own, the ones shared
   * with them and (an admin) the server's; in an organisation's, that organisation's and the ones of it shared with
   * them, never a personal one. `all`: an admin's "Everyone's projects", every project of every person and
   * organisation; `forbidden` for anyone else.
   */
  readonly scope?: 'all';
}

export interface CreateCodeProjectRequest {
  readonly name: string;
  /** Default: `org` (the current organisation). `server` needs the server's `server.projects.manage`. */
  readonly scope?: CodeProjectScope;
  readonly source: CodeProjectSource;
  readonly permissionMode?: PermissionMode;
  readonly settings?: CodeProjectSettingsPatch;
}

export interface UpdateCodeProjectRequest {
  readonly name?: string;
  readonly permissionMode?: PermissionMode;
  readonly settings?: CodeProjectSettingsPatch;
}

// ── files ─────────────────────────────────────────────────────────────────────────────────────────

export type CodeEntryKind = 'file' | 'dir' | 'symlink';

/** One entry of a lazily listed directory. */
export interface CodeTreeEntry {
  readonly name: string;
  /** Root-relative (`src/a.ts`). */
  readonly path: string;
  readonly kind: CodeEntryKind;
  /** Files: bytes (0 otherwise). */
  readonly size: number;
  /** The working-tree state for decorations (null: unchanged, or not a repository). */
  readonly git: GitFileState | null;
  /** Symlinks: resolves outside the project (listed, never followed). */
  readonly outsideRoot: boolean;
}

export interface CodeTreeQuery {
  /** The directory to list (default the root). */
  readonly path?: string;
  /** Entries to pass over (a truncated listing's `next`): reads the folder past `maxListEntries`, page by page. */
  readonly skip?: number;
}

export interface CodeTreeListing {
  readonly path: string;
  /** Directories first, then by name; `.git` never. */
  readonly entries: readonly CodeTreeEntry[];
  readonly truncated: boolean;
  /** When `truncated`: the `skip` that reads the next page (the listing's own count, so it holds across pages). */
  readonly next?: number;
}

export interface CodeFileQuery {
  readonly path: string;
  /** 1-based first line (default 1). */
  readonly startLine?: number;
  /** 1-based last line, inclusive (default: the end, within the read limit). */
  readonly endLine?: number;
}

/** GET …/file-bytes: the file at `path`, byte for byte. */
export interface CodeFileBytesQuery {
  readonly path: string;
}

/**
 * The largest file `GET …/file-bytes` answers (a bigger one is `validation`: the viewers say it is too large to show
 * and offer Download). The whole file is read into memory to cut a `Range` from it, so the limit is a memory bound.
 */
export const CODE_FILE_BYTES_MAX = 256_000_000;

/**
 * A file's content (`\n` line endings; `lineEnding` is the file's own) and its etag — what a write must name as
 * `baseEtag`. Binary files come back with `binary: true` and empty content.
 */
export interface CodeFile {
  readonly path: string;
  readonly content: string;
  readonly etag: string;
  readonly size: number;
  readonly binary: boolean;
  readonly encoding: 'utf-8' | 'utf-8-bom' | 'utf-16le' | 'utf-16be' | null;
  readonly lineEnding: 'lf' | 'crlf' | 'mixed' | 'none' | null;
  readonly totalLines: number;
  readonly startLine: number;
  readonly endLine: number;
  readonly truncated: boolean;
  /** A language id for the editor (`typescript`, `json`, `markdown`, …; null when unknown). */
  readonly language: string | null;
}

/** PUT …/file: the whole content against the etag read (`null`: create, the file must not exist). */
export interface WriteCodeFileRequest {
  readonly path: string;
  readonly content: string;
  readonly baseEtag: string | null;
}

export interface CodeFileWritten {
  readonly path: string;
  readonly etag: string;
  readonly size: number;
  readonly created: boolean;
}

/** POST …/folders: a new, empty folder (nested paths make their parents; an existing name is `conflict`). */
export interface CreateCodeFolderRequest {
  readonly path: string;
}

export interface CodeFolderCreated {
  readonly path: string;
}

/**
 * What to do when an uploaded file's path is taken: `ask` (the default) answers `conflict` so the app can ask;
 * `replace` overwrites the file; `keepBoth` saves it beside the old one as `name (2).ext`; `skip` leaves it.
 */
export const CODE_UPLOAD_CONFLICT_CHOICES = ['ask', 'replace', 'keepBoth', 'skip'] as const;
export type CodeUploadConflictChoice = (typeof CODE_UPLOAD_CONFLICT_CHOICES)[number];

/**
 * POST …/uploads: puts a finished upload (`POST /v1/uploads`, the chunked protocol) into the project's folder at
 * `path`, byte for byte (text or binary), as the person: the protected paths, the storage limit and shared files are
 * checked like a save. The upload is used up by it.
 */
export interface PlaceCodeUploadRequest {
  readonly uploadId: Id;
  readonly path: string;
  readonly onConflict?: CodeUploadConflictChoice;
}

export interface CodeUploadPlaced {
  /** Where the file is now (another name for `keepBoth`). */
  readonly path: string;
  readonly outcome: 'created' | 'replaced' | 'skipped';
  readonly size: number;
  /** `sha256:<hex>` of what was written; null when skipped. */
  readonly etag: string | null;
}

export interface CodeSearchQuery {
  /** Text, or a regular expression with `regex`. */
  readonly q: string;
  readonly regex?: boolean;
  readonly caseSensitive?: boolean;
  /** Only files matching this glob (`**\/*.ts`). */
  readonly include?: string;
  /** Default 200 (at most 500). */
  readonly limit?: number;
}

export interface CodeSearchMatch {
  readonly path: string;
  /** 1-based. */
  readonly line: number;
  /** 1-based, UTF-16 code units. */
  readonly column: number;
  readonly text: string;
}

export interface CodeSearchResult {
  readonly matches: readonly CodeSearchMatch[];
  readonly filesSearched: number;
  readonly truncated: boolean;
}

/** GET …/files: the project's file paths, for "go to file" (the tool host's `fs.glob`, `.gitignore` respected). */
export interface CodeFilesQuery {
  /** Only paths holding these characters in this order, case-insensitively (`mts` finds `src/math.ts`). */
  readonly q?: string;
  /** Default 200 (at most 1000). */
  readonly limit?: number;
}

export interface CodeFileList {
  /** Root-relative file paths, sorted. */
  readonly paths: readonly string[];
  /** More files matched than `limit`. */
  readonly truncated: boolean;
}

// ── git ───────────────────────────────────────────────────────────────────────────────────────────

export interface CodeDiffQuery {
  /** One file or directory. */
  readonly path?: string;
  /** The index against HEAD (default: the working tree against the index). */
  readonly staged?: boolean;
}

/** A commit runs the repository's hooks only while the project's `settings.runGitHooks` is on (default: skipped). */
export interface CommitCodeRequest {
  readonly message: string;
  /** Exactly these (default: every change). */
  readonly paths?: readonly string[];
}

export interface CreateCodeBranchRequest {
  readonly name: string;
  readonly from?: string;
  readonly switch?: boolean;
}

export interface SwitchCodeBranchRequest {
  readonly name: string;
}

export interface CodeCommitQuery extends PageQuery {
  /** Only commits touching this path. */
  readonly path?: string;
}

// ── terminals ─────────────────────────────────────────────────────────────────────────────────────

/**
 * A terminal (a PTY on the project's tool host). Output arrives as realtime `code.output` (`stream: 'pty'`) and
 * `code.exit` events with `streamId` = its id; input and resizes go as realtime actions.
 */
export interface CodeTerminal {
  readonly id: Id;
  readonly projectId: Id;
  readonly shell: string;
  readonly cols: number;
  readonly rows: number;
  readonly status: 'open' | 'exited';
  readonly exitCode: number | null;
  readonly createdAt: IsoTimestamp;
}

export interface OpenCodeTerminalRequest {
  readonly cols: number;
  readonly rows: number;
  /** Root-relative working directory (default the root). */
  readonly cwd?: string;
}

// ── test runs ─────────────────────────────────────────────────────────────────────────────────────

/** A test run. Progress: realtime `code.output` (its `id` as `streamId`) and `code.test` (each finished case). */
export interface CodeTestRun {
  readonly id: Id;
  readonly projectId: Id;
  readonly command: string;
  readonly status: 'running' | TestRunStatus;
  readonly summary: TestSummary;
  readonly suites: readonly TestSuite[];
  readonly startedAt: IsoTimestamp;
  readonly finishedAt: IsoTimestamp | null;
}

export interface StartCodeTestRunRequest {
  /** A name filter or a file, appended to the project's test command. */
  readonly filter?: string;
}

// ── language intelligence ─────────────────────────────────────────────────────────────────────────

/** 0-based line and UTF-16 character, as in the Language Server Protocol. */
export interface CodePosition {
  readonly line: number;
  readonly character: number;
}

export interface CodeRange {
  readonly start: CodePosition;
  readonly end: CodePosition;
}

export type CodeDiagnosticSeverity = 'error' | 'warning' | 'info' | 'hint';

export interface CodeDiagnostic {
  readonly path: string;
  readonly range: CodeRange;
  readonly severity: CodeDiagnosticSeverity;
  readonly message: string;
  /** Which checker (`typescript`, `eslint`). */
  readonly source: string | null;
  readonly code: string | null;
}

export interface CodeDiagnosticsQuery {
  /** One file (default: every file with diagnostics). */
  readonly path?: string;
}

export interface CodeDiagnostics {
  readonly diagnostics: readonly CodeDiagnostic[];
}

export type CodeCompletionKind =
  'function' | 'variable' | 'class' | 'interface' | 'property' | 'keyword' | 'module' | 'text';

export interface CodeCompletionItem {
  readonly label: string;
  readonly kind: CodeCompletionKind;
  readonly detail: string | null;
  /** What to insert (default the label). */
  readonly insertText: string | null;
}

export interface CodeLocation {
  readonly path: string;
  readonly range: CodeRange;
}

/** The methods a client can ask the language-server proxy (realtime action `code.lsp.request`). */
export type CodeLspMethod = 'hover' | 'completion' | 'definition';

/** The proxy's answer (realtime event `code.lsp.response`); `kind` matches the request's method. */
export type CodeLspResult =
  | { readonly kind: 'hover'; readonly contents: string; readonly range: CodeRange | null }
  | { readonly kind: 'completion'; readonly items: readonly CodeCompletionItem[]; readonly isIncomplete: boolean }
  | { readonly kind: 'definition'; readonly locations: readonly CodeLocation[] };

// ── agent sessions ────────────────────────────────────────────────────────────────────────────────

/** Where an agent session's tools run: the server's sandbox, or the client (CLI, desktop local mode). */
export type CodeToolHostKind = 'server' | 'client';

/** Tool groups a session's agent may use (the client leaves out what its capabilities turn off). */
export type CodeToolset = 'files' | 'commands' | 'git' | 'tests';

/**
 * `waiting`: a permission request or a pending edit needs the user. `closed`: archived by the person
 * (`CodeSession.archivedAt`; Archive replaced Close, 2026-12-02): no more replies, and it leaves the lists. The
 * word on the wire stays `closed` for older clients.
 */
export type CodeSessionStatus = 'idle' | 'running' | 'waiting' | 'closed';

/** How hard the model thinks for a reply (`/effort` in the composer, A2.17). Absent: the router's choice. */
/** `none`: no thinking at all where the model can stop (this app's agent, a local Qwen); `low`: a small window. */
export type CodeEffort = 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export const CODE_EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max'] as const satisfies readonly CodeEffort[];
/**
 * How a session's commands run on the machine its project is on (`CodeSession.commands`, 2026-11-26):
 * `sandbox`, bubblewrap with no network (only the project folder writable, the app's own data and the home's secrets
 * hidden, its own processes only); `sandbox-net`, the same sandbox with the network (installs and downloads work);
 * `free`, no sandbox (everything this app can reach: for a model the person trusts).
 */
export type CodeCommandMode = 'sandbox' | 'sandbox-net' | 'free';
export const CODE_COMMAND_MODES = ['sandbox', 'sandbox-net', 'free'] as const satisfies readonly CodeCommandMode[];
/** The mode a session runs with when the person chose none. */
export const DEFAULT_COMMAND_MODE: CodeCommandMode = 'sandbox-net';
/** The most machines one session's list may turn off. */
export const MAX_MACHINES_OFF = 200;

export interface CodeSessionRules {
  /** Every edit allowed for the rest of the session. */
  readonly edits: boolean;
  /** Command prefixes allowed (`pnpm test:*`). */
  readonly commands: readonly string[];
  /** Tools allowed (`git.commit`). */
  readonly tools: readonly string[];
}

/** A message sent while a reply runs that has not landed yet (`CodeSession.pendingSteers`). */
export interface PendingSteer {
  readonly id: Id;
  readonly text: string;
  /** The reply it starts if it misses the running one. */
  readonly replyId: Id;
  readonly sentAt: IsoTimestamp;
}

/**
 * The usage recovery a chat is waiting on, as it stands now: `generation` names the run (a new failure or a cancel
 * bumps it, so a stale scheduled job recognises it has been replaced), `state` its state, `runAt` the scheduled UTC
 * instant at which recovery should run (not when a run started), `accountId` the harness account the continuation
 * will run as (null: the chat's own pick or the project's), and `failedTurnId` the turn that hit the usage limit and
 * is continued (never re-sent from the start). Absent on the session: none pending.
 */
export interface CodeSessionRecovery {
  readonly generation: number;
  readonly state: 'waiting' | 'running';
  readonly runAt: IsoTimestamp;
  readonly accountId: Id | null;
  readonly failedTurnId: Id;
}

export interface CodeSession {
  readonly id: Id;
  readonly projectId: Id;
  readonly title: string;
  readonly permissionMode: PermissionMode;
  readonly toolHost: CodeToolHostKind;
  readonly toolsets: readonly CodeToolset[];
  readonly status: CodeSessionStatus;
  /** What "allow for this session" answers granted so far. */
  readonly rules: CodeSessionRules;
  readonly messageCount: number;
  /**
   * The session's FOCUS folder (./areas.ts): root-relative POSIX (`plugins/tabletop`), null or absent for the project
   * root. It is the START folder for instruction loading (its CLAUDE.md / AGENTS.md and each ancestor's up to the
   * root, nearest last so it wins) and the session's PRIMARY area for memory (retrieval favours notes of that area).
   * Files outside it stay reachable: the focus scopes context, never access.
   */
  readonly focusPath?: string | null;
  /**
   * The confirmed `ProjectArea` holding the focus (`areaForPath` over the project's confirmed areas), null or absent
   * when the focus is under none (the whole project). Derived from `focusPath` by the server, never trusted from
   * the client alone.
   */
  readonly areaId?: Id | null;
  /**
   * The model the person picked for the session's messages (`/model`, the composer's options): a model id,
   * `AUTO_MODEL_ID` (the routing ladder picks each message's), or null for no pick (the person's defaults). The same
   * on every device. Absent: a server older than the field (the client keeps the pick on the device instead).
   */
  readonly modelId?: Id | null;
  /** The effort the person picked for the session's messages (`/effort`), or null for the defaults; absent as above. */
  readonly effort?: CodeEffort | null;
  /**
   * The Claude account the person picked for this chat's Claude Code turns (`getCodeSessionClaudeAccounts`), or null:
   * the project's account. The same on every device; a fork keeps it. Absent: a server older than the field.
   */
  readonly claudeAccountId?: Id | null;
  /**
   * When the person pinned the session (`updateCodeSession { pinned }`), or null when it is not pinned. Pinned
   * sessions list first, the newest pin first, and show in the Code tab's Pinned section across projects
   * (`listPinnedCodeSessions`). The same on every device; closing a session unpins it. Absent: a server older than
   * the field (nothing is pinned).
   */
  readonly pinnedAt?: IsoTimestamp | null;
  /**
   * When the person archived it (`updateCodeSession { archived: true }`; Archive replaced Close): it runs nothing,
   * leaves the lists and keeps everything; the Archived list (`listCodeShelf`) finds it, Unarchive brings it back.
   * Null or absent: not archived.
   */
  readonly archivedAt?: IsoTimestamp | null;
  /**
   * When it was last cleared (`clearCodeSession`, `/clear`): the next turn starts with no history; the messages from
   * before it stay in the transcript behind a "cleared" divider (every message created before it). Null or absent:
   * never cleared.
   */
  readonly clearedAt?: IsoTimestamp | null;
  /**
   * How the session's commands run (`CodeCommandMode`), or null for the default (`DEFAULT_COMMAND_MODE`). Absent: a
   * server older than the field.
   */
  readonly commands?: CodeCommandMode | null;
  /**
   * The machines the person turned off for this session (machine ids): every machine is on until it is unticked here.
   * The agent's machine tools never list, run on or copy to one of them. Absent: a server older than the field.
   */
  readonly machinesOff?: readonly Id[];
  /**
   * The supervisor protections this chat set over its project's (2026-12-10; `SupervisorProtectionKey`): a switch
   * absent follows the project's (Project settings › Supervisor). A subagent follows its parent chat's. Absent: a
   * server older than the field.
   */
  readonly protections?: Partial<SupervisorProtectionValues>;
  /**
   * Whether this machine can make the command sandbox (false: every mode runs commands directly, and the session
   * settings say so). Only on the session's own read.
   */
  readonly sandboxAvailable?: boolean;
  /**
   * Auto Resume: when a harness turn stops on a usage limit, continue the saved conversation five minutes after the
   * stated reset (`CodeSessionClaudeAccount.automationResetsAt`). Default false; absent from an older server.
   */
  readonly autoResume?: boolean;
  /**
   * Account Cycling: when the current account hits a usage limit, wait five minutes then continue on the next
   * account of `accountCycle` with no automation hold. With `autoResume` also on and every account held, the one
   * that frees first is resumed. Independent of `autoResume`. Default false; absent from an older server.
   */
  readonly accountCycling?: boolean;
  /**
   * The explicit ordered per-chat account allowlist account cycling runs through (`Id`s of
   * `getCodeSessionClaudeAccounts`'s `accounts`); EMPTY means none is eligible. Absent from an older server.
   */
  readonly accountCycle?: readonly Id[];
  /**
   * A pending automatic recovery for a turn that failed, as it stands (`CodeSessionRecovery`). Absent: none pending.
   */
  readonly recovery?: CodeSessionRecovery;
  /**
   * A Chat-tab chat's settings, the one chat's (one chat, step 14b; on the session's own read, its update and a chat's
   * start; absent elsewhere and from a server older than them): the custom assistant it was started with
   * (`Assistant.id`, kept as it was; null: none), the knowledge bases whose passages open each reply, the memory switch
   * (false: no memory block, recall or memory tools in its turns) and whether it is a temporary chat (no memory either).
   */
  readonly assistantId?: Id | null;
  readonly knowledgeBaseIds?: readonly Id[];
  readonly useMemory?: boolean;
  readonly temporary?: boolean;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
  /**
   * The reply id (`Message.replyId`) of the turn the session is answering now, when one runs on this server: what
   * Stop names. Only on the session's own read.
   */
  readonly answeringReplyId?: string;
  /**
   * The messages sent to the running reply that have not landed yet (steering, `steerCodeMessage`), oldest first: what a
   * page that left the chat and came back shows as still queued. Each leaves this list as it lands, is carried or
   * returned (the reply's `steer` part says which). Only on the session's own read; absent: none wait.
   */
  readonly pendingSteers?: readonly PendingSteer[];
  /**
   * Who answers its turns here (the same answer as `CodeSessionRunsOn.engine`): this app's agent, or Claude Code as
   * the project's Claude account (its label and the models it takes), or a refusal. Only on the session's own read.
   */
  readonly engine?: CodeSessionEngine;
  /**
   * True for a projectless chat (`listProjectlessChats`): no folder, no file, git or sandbox tools (`toolsets` is
   * empty), and "Move into a project…" (`moveProjectlessChat`) is how it gets them. Absent: a project's session.
   */
  readonly projectless?: boolean;
  /**
   * A projectless chat's project it works in (`updateCodeSession` › `workingProjectId`, or its agent's
   * `work_in_project`): its turns have that project's folder and tools while the chat stays in the Chat tab. Null:
   * none (no folder). Absent: a project's own session, or an older server.
   */
  readonly workingProject?: { readonly id: Id; readonly name: string } | null;
}

export interface StartCodeSessionRequest {
  readonly title?: string;
  /** Default: the project's. `bypass` only where the server allows it. */
  readonly permissionMode?: PermissionMode;
  readonly toolHost: CodeToolHostKind;
  /** Default: all four. */
  readonly toolsets?: readonly CodeToolset[];
  /**
   * The focus folder (`CodeSession.focusPath`). Give `focusPath`, or `areaId` alone to focus on that confirmed area's
   * folder; with both, the folder must lie inside the area. Null: the project root. Absent: the root (start), or no
   * change (update).
   */
  readonly focusPath?: string | null;
  readonly areaId?: Id | null;
}

export interface UpdateCodeSessionRequest {
  readonly title?: string;
  /** Takes effect for the next tool call (switching modes mid-turn is allowed). */
  readonly permissionMode?: PermissionMode;
  /** `closed`: the same as `archived: true` (Close became Archive; older clients send it). */
  readonly status?: 'closed';
  /**
   * True archives the session: it takes no more replies, leaves the lists, is unpinned and its scratch folder is removed
   * (refused while it answers); false unarchives it. Absent: no change.
   */
  readonly archived?: boolean;
  /**
   * The focus folder (`CodeSession.focusPath`). Give `focusPath`, or `areaId` alone to focus on that confirmed area's
   * folder; with both, the folder must lie inside the area. Null: the project root. Absent: the root (start), or no
   * change (update).
   */
  readonly focusPath?: string | null;
  readonly areaId?: Id | null;
  /** The model later messages ask for (`CodeSession.modelId`); null: no pick (the defaults). Absent: no change. */
  readonly modelId?: Id | null;
  /** The effort later messages ask for (`CodeSession.effort`); null: the defaults. Absent: no change. */
  readonly effort?: CodeEffort | null;
  /**
   * The Claude account later Claude Code turns run as (`CodeSession.claudeAccountId`): one of
   * `getCodeSessionClaudeAccounts`'s `accounts` (another is refused), or null for the project's. A reply running now
   * keeps its account. Absent: no change.
   */
  readonly claudeAccountId?: Id | null;
  /**
   * The API account one platform's calls use in this chat on `harness` (`getCodeSessionAccountPicks`): one of that
   * platform's `accounts` there (another is refused, naming the ones it may use), or null to drop the pick. A reply
   * running now keeps its accounts. Absent: no change.
   */
  readonly accountPick?: CodeSessionAccountPick;
  /**
   * True pins the session (`CodeSession.pinnedAt`; a pinned one keeps its time), false unpins it. Absent: no change.
   */
  readonly pinned?: boolean;
  /**
   * A projectless chat: the project it works in from its next reply (one the person may change), or null for none
   * (`CodeSession.workingProject`). Refused on a project's own session. Absent: no change.
   */
  readonly workingProjectId?: Id | null;
  /** How later commands run (`CodeSession.commands`); null: the default. Absent: no change. */
  readonly commands?: CodeCommandMode | null;
  /** The machines turned off for the session, the whole list (`CodeSession.machinesOff`). Absent: no change. */
  readonly machinesOff?: readonly Id[];
  /** Auto Resume on or off (`CodeSession.autoResume`). Absent: no change. */
  readonly autoResume?: boolean;
  /** Account Cycling on or off (`CodeSession.accountCycling`), independent of `autoResume`. Absent: no change. */
  readonly accountCycling?: boolean;
  /** The ordered per-chat account allowlist, the whole list; empty means none eligible. Absent: no change. */
  readonly accountCycle?: readonly Id[];
  /**
   * True cancels a pending recovery (`CodeSession.recovery`): it invalidates the current recovery generation, so a
   * stale scheduled job recognises it has been replaced and does nothing. Absent or false: no change.
   */
  readonly cancelRecovery?: boolean;
  /** The chat's own supervisor protections, the whole layer (`CodeSession.protections`; {}: all follow the project). */
  readonly protections?: Partial<SupervisorProtectionValues>;
  /** The chat's custom assistant (`CodeSession.assistantId`); null: none. Absent: no change. */
  readonly assistantId?: Id | null;
  /** The knowledge bases opening each reply, the whole list (an unknown one: 400). Absent: no change. */
  readonly knowledgeBaseIds?: readonly Id[];
  /** Memory on or off for its turns (`CodeSession.useMemory`). Absent: no change. */
  readonly useMemory?: boolean;
}

/** What the user is looking at, sent with a message as context. */
export interface CodeMessageContext {
  readonly openFiles?: readonly string[];
  readonly selection?: { readonly path: string; readonly startLine: number; readonly endLine: number };
  /**
   * The document in front of the person (a chat's canvas: the one open beside it, else the newest one its replies
   * wrote; the documents API's `MarkdownDocument.id`): the reply's turn reads which document "it" is, so "make it
   * shorter" edits that one (a new version). Absent: none.
   */
  readonly documentId?: Id;
}

/**
 * The `modelId` that asks for main-turn Auto (A2.39 for the main turn): the Fast router picks the routing ladder entry
 * the reply runs on, whatever the session's routing mode (`/model auto`).
 */
export const AUTO_MODEL_ID = 'auto';

export interface SendCodeMessageRequest {
  readonly clientMessageId: string;
  readonly assistantClientMessageId: string;
  readonly content: string;
  /**
   * The model the person picked for this session (`/model`), or `AUTO_MODEL_ID` (`auto`: routed over the ladder).
   * Absent: routed over the ladder while the session's routing mode is on (the default), else the host's default.
   */
  readonly modelId?: Id;
  /** The effort the person picked for this session (`/effort`); absent: the router's choice. */
  readonly effort?: CodeEffort;
  readonly context?: CodeMessageContext;
  /**
   * Re-attaching to a reply already running or finished (the same `assistantClientMessageId`): how many of its events
   * this client already holds, not counting `message.created`. The server sends only the later ones (default 0: all).
   */
  readonly resumeAfter?: number;
  /**
   * This client reads `message.activity` (what the turn is doing between its parts): sent only when true, since an
   * older client's stream parser refuses an event type it does not know. `resumeAfter` counts them only then.
   */
  readonly liveActivity?: boolean;
  /**
   * Re-attaching (the same `assistantClientMessageId`, no `resumeAfter`): the reply as it stands now comes in ONE
   * `message.created` (its `content` and `parts` so far), then the stretch of words still open is sent again whole
   * (`message.part` at its index, so its words stream on into its document), then the latest `message.activity`, then
   * only the events after that. Without it every event since the reply began is sent again (a long reply's tens of
   * megabytes, 2026-11-29: a page opening a running chat drew the reply growing back from nothing). Ignored with
   * `resumeAfter`, whose count is of the events one by one.
   */
  readonly snapshot?: boolean;
  /**
   * Files the person attached (finished uploads, `ApiClient.upload`; a Chat-tab chat's attachments on the one chat),
   * at most `MAX_CODE_MESSAGE_ATTACHMENTS`: the reply reads them (Claude Code and the harnesses as files, a picture as
   * an image; this app's agent in a project from its `attachments/` folder, in a projectless chat a text file's words
   * inline and a picture shown), and the transcript shows them under the person's words (`attachment` parts of
   * `<turn>:in`). A missing one is refused (404) before the reply starts. Ignored when re-attaching. Absent: none.
   */
  readonly attachmentIds?: readonly Id[];
}

/** The most files one message of a session carries (`SendCodeMessageRequest.attachmentIds`). */
export const MAX_CODE_MESSAGE_ATTACHMENTS = 20;

/**
 * `steerCodeMessage`: a message sent while the session's reply runs (2026-11-29). It lands between two of the running reply's steps, as a
 * `steer` part of that reply where the agent read it; one that arrives after the reply's last step starts the next
 * reply instead (`assistantClientMessageId`), and one the person stops the reply before is returned to them.
 */
export interface SteerCodeMessageRequest {
  /** The message's own id: the same id sent again is the same message (it is never queued twice). */
  readonly clientMessageId: string;
  /** The reply it starts when it misses the running one (a `steer` part `carried` names it). */
  readonly assistantClientMessageId: string;
  readonly content: string;
}

/** `queued`: it waits for the running reply `replyId`'s next step. `idle`: no reply runs; send it as a message. */
export interface SteerCodeMessageResult {
  readonly status: 'queued' | 'idle';
  readonly replyId: Id | null;
}

export interface RespondCodePermissionRequest {
  readonly decision: PermissionDecision;
}

/** Accept or reject a pending edit whole (`decision`), or hunk by hunk (`hunks`; unnamed hunks stay pending). */
export interface DecideCodeEditRequest {
  readonly decision?: 'accept' | 'reject';
  readonly hunks?: readonly HunkDecisionRequest[];
}

/**
 * One hunk of a pending edit approved or sent back by its `review_hunk` card (`reviewCodeHunk`, the `review` action),
 * with the person's note. Its edit is written once every hunk is decided, with only the approved ones.
 */
export interface ReviewCodeHunkRequest {
  readonly verdict: Exclude<ReviewVerdictStatus, 'pending'>;
  readonly comment?: string;
}

export interface RestoreCodeCheckpointResult {
  /** The part, now with `restoredAt`. */
  readonly checkpoint: CheckpointPart;
  readonly restored: readonly string[];
  readonly deleted: readonly string[];
}

/**
 * What a rewind puts back (2026-12-02, as Claude Code's `/rewind` asks): the conversation only (the turn and
 * every later one leave it; the files stay as they are), the conversation and the files (the turn's checkpoint puts
 * them back), or the files only (the conversation stays). The files need the turn's checkpoint.
 */
export const CODE_REWIND_RESTORES = ['conversation', 'conversation_and_files', 'files'] as const;
export type CodeRewindRestore = (typeof CODE_REWIND_RESTORES)[number];

/**
 * How a session goes on after its conversation was rewound: `exact` (the next turn has exactly the kept turns: this
 * app's agent, or Claude Code continuing a fork of its own conversation), `summary` (the harness starts a fresh
 * conversation with a summary of the kept turns: Claude Code where it cannot fork, Codex, OpenCode).
 */
export const CODE_REWIND_CONTINUATIONS = ['exact', 'summary'] as const;
export type CodeRewindContinuation = (typeof CODE_REWIND_CONTINUATIONS)[number];

export interface RewindCodeSessionRequest {
  /** Absent: the conversation and the files when the turn has a checkpoint, else the conversation only. */
  readonly restore?: CodeRewindRestore;
}

/** What `rewindCodeSession` did: the files put back as they were before the turn, and the messages it took out. */
export interface RewindCodeSessionResult {
  readonly restored: readonly string[];
  readonly deleted: readonly string[];
  /** The rewound turn's messages and every later one's (the person's words and the reply), oldest first; none for files only. */
  readonly droppedMessageIds: readonly Id[];
  /** What it put back. */
  readonly restore: CodeRewindRestore;
  /** How the session goes on (null: the conversation was not rewound). */
  readonly continues: CodeRewindContinuation | null;
}

/**
 * What `switchCodeMessageVersion` did (one chat, step 14d): the chosen version of a message and the conversation that
 * followed it are on show now, in place of the version that was (still kept among the message's `versions`).
 */
export interface SwitchCodeMessageVersionResult {
  /** How the session goes on, as after a rewind (null: that version was already on show). */
  readonly continues: CodeRewindContinuation | null;
}

/** `compactCodeSession`: compact the conversation now (the composer's `/compact`, the agent panel's menu). */
export interface CompactCodeSessionRequest {
  /** What the summary should keep (`/compact keep the API design decisions`); at most 500 characters. */
  readonly focus?: string;
}

/**
 * What `compactCodeSession` did. `compacted` false: there was nothing to summarise yet (the history fits what is
 * kept) or the summary could not be written; the history is as it was. Token counts are estimates (four characters a
 * token) of the history a turn sends, before and after, the same as the automatic compaction's.
 */
export interface CompactCodeSessionResult {
  readonly compacted: boolean;
  readonly tokensBefore: number;
  readonly tokensAfter: number;
  /** How many turns the summary now stands in for. */
  readonly summarisedTurns: number;
}

/** Where a starting-context item goes: the system prompt, the first messages (a summary) or the tool list. */
export type CodeContextPlace = 'system' | 'messages' | 'tools';

export type CodeContextKind =
  'memory' | 'recalled' | 'mode' | 'instructions' | 'brief' | 'handoff' | 'family' | 'summary' | 'tools';

/** One thing a session's next turn starts with, and its size (A2.31). */
export interface CodeContextItem {
  readonly kind: CodeContextKind;
  /** What it is (`AGENTS.md`, `Model family: claude`). */
  readonly label: string;
  /** Estimated tokens. */
  readonly tokens: number;
  readonly chars: number;
  readonly in: CodeContextPlace;
  /** The text itself, for an item the preview shows whole (the working policy, A4g.14); absent for the rest. */
  readonly text?: string;
  /** True for an instruction file cut to fit its cap or the session's instruction budget (the agent was told where the rest is). */
  readonly truncated?: boolean;
}

/** The visible starting context: built by the same function as the system prompt the next turn sends. */
export interface CodeStartingContext {
  readonly items: readonly CodeContextItem[];
  readonly totalTokens: number;
  /** The model family whose profile shaped it. */
  readonly family: string;
}

/** A `tool.request` event's call: tool-host protocol v1 (`tool`, `input`), validated by the host that runs it. */
export interface CodeToolCall {
  readonly id: Id;
  readonly tool: string;
  readonly input: Readonly<Record<string, unknown>>;
  /** The tool-host protocol version the server speaks (`1.0`). */
  readonly protocol: string;
}

/** A client-hosted tool's result, posted back (`submitCodeToolResult`). */
export type CodeToolResult =
  | { readonly ok: true; readonly output: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly error: { readonly code: ToolErrorCode; readonly message: string } };

export interface SubmitCodeToolResultRequest {
  readonly callId: Id;
  readonly result: CodeToolResult;
}

/** A crew card's action on one subagent (A2.7): pause it at its next step, resume it, or stop it (and its own). */
export interface ActOnCodeSubagentRequest {
  readonly op: 'pause' | 'resume' | 'stop';
}

/**
 * What `actOnCodePart` answers: the updated part, the restore's result, the subagent as it now is, or null (`stop`
 * is the stream's cancel).
 */
export type CodePartActionResult =
  PermissionRequestPart | FileEditPart | ReviewHunkPart | RestoreCodeCheckpointResult | SubagentNode | null;

/**
 * A secret kept for a project or an organisation (A3.14, DESIGN § Additions 6: secrets by reference). Every read
 * answers its NAME and metadata, never its value: a value goes in once (`putCodeProjectSecret`) and only ever
 * comes out again as an environment variable of a command run in the project's sandbox, by its name.
 */
export interface ProjectSecret {
  /** The environment variable the value is delivered as (`[A-Za-z_][A-Za-z0-9_]*`). */
  readonly name: string;
  /** `project`: this project's own; `org`: the organisation's, given to every organisation project. */
  readonly scope: 'project' | 'org';
  readonly description: string;
  /** `import`: moved in from a project's files by the secret scan of a legacy import. */
  readonly source: 'manual' | 'import';
  /** An organisation secret a project secret of the same name replaces (listed for a project only). */
  readonly overridden: boolean;
  readonly updatedAt: IsoTimestamp;
  /** Who last set it (a display name); null once that account is gone. */
  readonly updatedBy: string | null;
  /** The last time a command received it; null before any. */
  readonly lastUsedAt: IsoTimestamp | null;
}

export interface ProjectSecretList {
  readonly items: readonly ProjectSecret[];
  /** The caller may add, replace and remove these (the list is the same either way). */
  readonly canManage: boolean;
}

/** Sets a secret. The value is write-only: no endpoint returns it. */
export interface PutProjectSecretRequest {
  readonly value: string;
  readonly description?: string;
}

/** Whether a project's nightly bundle exists and still restores to what the project holds (A4b.7). */
export type CodeBackupState = 'ok' | 'failed' | 'skipped' | 'none';
export type CodeRestoreCheckResult = 'match' | 'drifted' | 'unreadable' | 'not-run';

/** One `git bundle` of a project (every ref, `refs/cuck/*` included). */
export interface CodeBackupBundle {
  readonly id: string;
  readonly createdAt: IsoTimestamp;
  readonly sizeBytes: number;
  readonly refCount: number;
}

export interface CodeProjectBackup {
  readonly projectId: Id;
  readonly state: CodeBackupState;
  readonly lastRunAt: IsoTimestamp | null;
  readonly lastSuccessAt: IsoTimestamp | null;
  /** Why the last run failed or was skipped (no commits yet); null when it succeeded. */
  readonly detail: string | null;
  /** Newest first. */
  readonly bundles: readonly CodeBackupBundle[];
  readonly restoreCheck: {
    readonly result: CodeRestoreCheckResult;
    readonly checkedAt: IsoTimestamp | null;
    /** The refs that differ (`refs/heads/main`), or why the bundle could not be read. */
    readonly detail: string | null;
  };
}

/** The server's backup settings and the last nightly run (server admins). */
export interface CodeBackupSettings {
  /** Bundles older than this many days are deleted (the newest of a project is always kept). */
  readonly retentionDays: number;
  readonly lastRun: {
    readonly at: IsoTimestamp;
    readonly projects: number;
    readonly ok: number;
    readonly failed: number;
    readonly skipped: number;
  } | null;
}

export interface UpdateCodeBackupSettingsRequest {
  readonly retentionDays: number;
}

/**
 * Where a session's turns run (ledger L.23, the LAN swarm): here (this instance's own engine, `peer` null), or on a
 * paired peer's engine (its Claude Code or OpenCode, in one of ITS folders, under ITS ceiling for this instance, signed
 * in with its own account). The transcript, the approvals and the ledger stay here; what crosses is the lease, the tool
 * calls and the session's events. A peer that goes away leaves the session `unavailable`, never finished.
 */
export interface CodeSessionPeer {
  readonly instanceId: string;
  readonly name: string;
  readonly engine: ExternalEngineKind;
  /** The folder on the peer its engine works in (inside the peer's project folders). */
  readonly folder: string;
  /** `unavailable`: the peer went away (its last turn ended interrupted); the next turn is refused until it is back. */
  readonly state: 'ready' | 'unavailable';
  readonly reason: string | null;
}

/** The paired instances that could run a session now (connected, lending engines). */
export interface CodeSessionPeerChoice {
  readonly instanceId: string;
  readonly name: string;
}

/**
 * A session whose turns run here but whose tools run on an SSH machine (docs/architecture/ssh-machines.md § Sessions):
 * its files, commands, tests and git in `folder` on that machine, over SSH from this app.
 */
export interface CodeSessionMachine {
  readonly machineId: Id;
  readonly name: string;
  /** The folder on the machine the session works in (the machine's projects folder, or one inside it). */
  readonly folder: string;
  /** `unavailable`: the machine is not reachable now, or its host key changed; the next turn says why. */
  readonly state: 'ready' | 'unavailable';
  readonly reason: string | null;
}

/** An SSH machine a session could work on: one this app may use at Direct or Full, and its projects folder. */
export interface CodeSessionMachineChoice {
  readonly machineId: Id;
  readonly name: string;
  readonly folder: string;
}

/**
 * Which agent answers a session's turns when they run here (2026-11-20): this app's own agent, billed to the API
 * pools, or Claude Code (the unmodified `claude` binary) as the project's Claude account for this person, billed to
 * that account (Settings › Claude Code accounts: the account, and whether the project's sessions use it).
 */
export type CodeSessionEngine =
  | {
      readonly kind: 'agent';
      /**
       * Set when the project's Claude account ran out of usage and the project says to continue on the API (`whenOut:
       * api`): which account, and until when this app's agent answers instead. Absent otherwise.
       */
      readonly ranOut?: { readonly account: { readonly id: Id; readonly label: string }; readonly until: IsoTimestamp };
    }
  | {
      readonly kind: 'claude-code';
      /** The Claude account its turns run as (its label only: never a sign-in). */
      readonly account: { readonly id: Id; readonly label: string };
      /**
       * The models Claude Code takes for this session (`--model`): what a client's model picker offers instead of
       * this app's models, with no Auto (main-turn routing never applies to a turn on Claude Code). Not naming one
       * runs Claude Code's own default for the account. Absent from a server older than this field: a client then
       * offers `CLAUDE_CODE_MODELS`.
       */
      readonly models?: readonly ClaudeCodeModel[];
      /**
       * The model Claude Code said it ran on in this session's last run (its `init`; `claude-opus-5-5`), so an alias or
       * Claude Code's default shows what it is today. Absent: not run yet, or an older server.
       */
      readonly reportedModel?: string;
    }
  /**
   * Another program registered as a harness (./chat-harnesses.ts: OpenCode, Codex), as one of the person's accounts:
   * its models are what the per-chat model menu offers instead of this app's, with no Auto.
   */
  | {
      readonly kind: 'harness';
      readonly harness: RegisteredChatHarnessId;
      readonly account: { readonly id: Id; readonly label: string };
      readonly models: readonly ChatHarnessModel[];
      /** The model the harness said it ran on last; absent: not run yet. */
      readonly reportedModel?: string;
    }
  /**
   * Its account cannot run now (revoked, none at all): its turns are refused with `reason`, never moved to the API.
   * `harness`: which harness it was (absent: Claude Code, as before the field).
   */
  | { readonly kind: 'refused'; readonly reason: string; readonly harness?: ExternalChatHarnessId };

/** A model Claude Code takes with `--model`: an alias that always means that family's newest, or one version. */
export interface ClaudeCodeModel {
  /** What a message's `modelId` names to run on it. */
  readonly id: string;
  /** Its name, as data (a family for an alias, "Opus 5.5" for a version). */
  readonly name: string;
  /** `latest`: an alias Claude Code resolves to the newest of its family; `version`: that exact model. Absent: `latest`. */
  readonly kind?: 'latest' | 'version';
  /** One line on it, as data (what the alias means today; a version's effort or context note). */
  readonly note?: string;
}

/**
 * The models a session on Claude Code offers (`CodeSessionEngine.models`; 2026-11-28): Claude Code's aliases, which always run the newest of their family,
 * then every version it takes by its full name (code.claude.com model-config; platform.claude.com models overview,
 * 2026-11-28). A version the account cannot use is refused by Claude Code itself, said on the reply.
 */
export const CLAUDE_CODE_MODELS: readonly ClaudeCodeModel[] = [
  {
    id: 'fable',
    name: 'Fable',
    kind: 'latest',
    note: 'The newest Fable (Fable 5.2 on 2026-12-21): the hardest, longest tasks',
  },
  { id: 'opus', name: 'Opus', kind: 'latest', note: 'The newest Opus this Claude Code knows' },
  { id: 'sonnet', name: 'Sonnet', kind: 'latest', note: 'The newest Sonnet this Claude Code knows' },
  { id: 'haiku', name: 'Haiku', kind: 'latest', note: 'The newest Haiku (Haiku 5.5 on 2026-11-28)' },
  { id: 'opusplan', name: 'Opus plan, Sonnet build', kind: 'latest', note: 'Opus while planning, Sonnet for the work' },
  { id: 'claude-fable-5-2', name: 'Fable 5.2', kind: 'version' },
  { id: 'claude-fable-5-1', name: 'Fable 5.1', kind: 'version' },
  { id: 'claude-fable-5', name: 'Fable 5', kind: 'version' },
  { id: 'claude-opus-5-6', name: 'Opus 5.6', kind: 'version' },
  { id: 'claude-opus-5-5', name: 'Opus 5.5', kind: 'version' },
  { id: 'claude-opus-5', name: 'Opus 5', kind: 'version' },
  { id: 'claude-opus-4-8', name: 'Opus 4.8', kind: 'version' },
  { id: 'claude-opus-4-7', name: 'Opus 4.7', kind: 'version' },
  { id: 'claude-opus-4-6', name: 'Opus 4.6', kind: 'version', note: 'No extra-high effort (runs as high)' },
  {
    id: 'claude-opus-4-6[1m]',
    name: 'Opus 4.6 (1M context)',
    kind: 'version',
    note: 'No extra-high effort (runs as high)',
  },
  { id: 'claude-opus-4-5', name: 'Opus 4.5', kind: 'version', note: 'Effort low to high only' },
  { id: 'claude-sonnet-5-6', name: 'Sonnet 5.6', kind: 'version' },
  { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5', kind: 'version' },
  { id: 'claude-sonnet-5', name: 'Sonnet 5', kind: 'version' },
  { id: 'claude-sonnet-4-6', name: 'Sonnet 4.6', kind: 'version', note: 'No extra-high effort (runs as high)' },
  {
    id: 'claude-sonnet-4-6[1m]',
    name: 'Sonnet 4.6 (1M context)',
    kind: 'version',
    note: 'No extra-high effort (runs as high)',
  },
  { id: 'claude-sonnet-4-5', name: 'Sonnet 4.5', kind: 'version', note: 'No effort control' },
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5', kind: 'version' },
  { id: 'claude-haiku-4-5', name: 'Haiku 4.5', kind: 'version', note: 'No effort control' },
];

export interface CodeSessionRunsOn {
  readonly sessionId: Id;
  /** Who answers its turns here (a peer runs its own engine instead, and an SSH machine's session keeps the agent). */
  readonly engine: CodeSessionEngine;
  /** null: this instance runs its turns. */
  readonly peer: CodeSessionPeer | null;
  readonly choices: readonly CodeSessionPeerChoice[];
  /** The SSH machine its tools run on (its turns run here), or null. */
  readonly machine: CodeSessionMachine | null;
  readonly machineChoices: readonly CodeSessionMachineChoice[];
  /** The session's Claude Code side (it ran on Claude Code here or in a terminal), or null. */
  readonly claudeCode: CodeSessionClaudeCode | null;
  /** "Carry the conversation into Claude Code": a Claude Code turn is told what the agent did without it (default on). */
  readonly carryConversation: boolean;
  /**
   * Ultracode on its Claude Code runs (default off): Claude plans a multi-agent workflow for each substantive task, at
   * the session's effort (it needs a model with extra-high effort), using more of the account's usage. Absent: an older
   * server.
   */
  readonly ultracode?: boolean;
  /**
   * Changes made while a reply ran (`setCodeSessionRunsOn` mid-turn): kept, and applied when that reply ends (the
   * last value of each wins); the reply that runs keeps what it started with. Absent: nothing waits.
   */
  readonly pending?: CodeSessionRunsOnPending;
  /**
   * The chat's harness here (./chat-harnesses.ts): what `engine` runs, by id, even when it is refused now. Absent: an
   * older server (read `engine`).
   */
  readonly harness?: ChatHarnessId;
}

/** What waits for the running reply to end before it applies (each absent: no change waits). */
export interface CodeSessionRunsOnPending {
  /** The harness: true Claude Code, false this app's agent (or another harness: `harness` then says which). */
  readonly claudeCode?: boolean;
  /** The harness that waits (./chat-harnesses.ts), when one does. */
  readonly harness?: ChatHarnessId;
  readonly carryConversation?: boolean;
  readonly ultracode?: boolean;
  /** A move (to a paired instance, an SSH machine, or back here) waits. */
  readonly move?: boolean;
}

/** GET …/runs-on/folders: the folders a session could move to on the paired instances (L.23). */
export interface CodeSessionPeerFoldersQuery {
  /** An instance id or name (default `auto`: every instance in `choices`). */
  readonly instance?: string;
}

/** One instance's folders a session may run in there: its project roots and the folders directly in them. */
export interface CodeSessionPeerFolders {
  readonly instanceId: string;
  readonly name: string;
  readonly folders: readonly string[];
  /** Why it lists none (it lets this computer go only to Sandbox, it did not answer), or null. */
  readonly reason: string | null;
}

export interface CodeSessionPeerFolderList {
  readonly sessionId: Id;
  /** The instances asked (connected now, lending their engines); empty when none is. */
  readonly instances: readonly CodeSessionPeerFolders[];
}

/** Moves a session: `peer` null brings it back here; `instance` is an instance id, a name, or `auto` (the first that answers). */
export interface SetCodeSessionRunsOnRequest {
  readonly peer: {
    readonly instance: string;
    readonly engine: ExternalEngineKind;
    readonly folder: string;
  } | null;
  /**
   * Put the session's tools on an SSH machine (its turns stay here), in its projects folder or a folder inside it;
   * null takes them back to this computer. Given with `peer` null.
   */
  readonly machine?: { readonly machineId: Id; readonly folder: string } | null;
  /** The Claude Code session switch (2026-11-24): a session runs on Claude Code only when this is on. */
  readonly claudeCode?: boolean;
  /**
   * The chat's harness (./chat-harnesses.ts; 2026-11-29, "Convert harness"): `cuck-code`, `claude-code`,
   * `opencode`, `codex`. Wins over `claudeCode` when both are given. Refused, saying why, for one that cannot answer
   * here now (`listChatHarnesses`' availability).
   */
  readonly harness?: ChatHarnessId;
  /** The per-session "Carry the conversation into Claude Code" setting. */
  readonly carryConversation?: boolean;
  /** The per-session Ultracode switch (Claude Code runs only). */
  readonly ultracode?: boolean;
}

/**
 * What happens to a deleted project's folder: `removed` when it is inside the app's own projects folder
 * (PROJECTS_ROOT), with every file in it; `kept` when it is somewhere else on disk (reached through a link), where its
 * files stay and only the project goes.
 */
export type CodeProjectFilesFate = 'removed' | 'kept';
export const CODE_PROJECT_FILES_FATES = ['removed', 'kept'] as const satisfies readonly CodeProjectFilesFate[];

/** GET …/deletion: what deleting the project would do, and what stops it now (the confirm reads it before asking). */
export interface CodeProjectDeletion {
  readonly projectId: Id;
  readonly name: string;
  /** Whether the caller may delete it (the right to change it: its owner, or `projects.manage` for its organisation). */
  readonly canDelete: boolean;
  /** Its folder on the machine the app runs on, as a full path (to show). */
  readonly folder: string;
  readonly files: CodeProjectFilesFate;
  /** How many agent sessions go with it (their conversations, checkpoints and waiting cards). */
  readonly sessions: number;
  /**
   * Sessions answering or waiting on someone now: the delete is refused until they stop. `titles` names the caller's
   * own (a session is its person's); `others` counts everyone else's.
   */
  readonly running: { readonly titles: readonly string[]; readonly others: number };
  /** Linked to a job on the linked hub (AutoHUB's Launch Site): the delete unlinks it there first. */
  readonly linkedToHub: boolean;
}

/** DELETE …/projects/:projectId: the project is gone; what went with it. */
export interface CodeProjectDeleted {
  readonly projectId: Id;
  /** How many agent sessions went with it. */
  readonly sessions: number;
  /** `failed`: the project is gone but its folder could not be removed (it is still there; the log says why). */
  readonly files: CodeProjectFilesFate | 'failed';
  /** `unlinked` from its hub job; `failed`: the hub could not be told (unlink it on the job there); null: not linked. */
  readonly hub: 'unlinked' | 'failed' | null;
  /**
   * What each module deleted of its own for the project, by module then table or kind, with a count (a module that
   * held nothing is absent). The AI spend ledger and the data trail are history and are kept.
   */
  readonly removed: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

/**
 * A session's Claude Code side (2026-11-20: switching between this app and the `claude` CLI): the Claude Code session it continues, the Claude account whose own folder holds it, where
 * it started (`app`: a turn here ran on Claude Code; `terminal`: Claude Code run in a terminal under that account in
 * the project's folder, read in here as it went), and the exact command that reopens it in a terminal.
 */
export interface CodeSessionClaudeCode {
  readonly engineSessionId: string;
  readonly account: { readonly id: Id; readonly label: string };
  readonly startedIn: 'app' | 'terminal';
  /** `<command> claude --resume <this session's id>`: Claude Code reopens this very session, as that account. */
  readonly command: string;
}

/**
 * `GET /v1/code/sessions/:sessionId/claude-code`: what `<command> claude --resume <session>` needs on THIS machine:
 * the Claude Code session, the account's own config folder (where Claude Code keeps it) and the project's folder (where
 * it ran). `not_found` when the session never ran on Claude Code.
 */
export interface GetCodeSessionClaudeCodeResult extends CodeSessionClaudeCode {
  readonly sessionId: Id;
  readonly projectId: Id;
  readonly configFolder: string;
  readonly projectFolder: string;
  /**
   * The folder Claude Code ran in when the session started there (a checkout linked to the project, a subfolder of
   * it, a worktree), or null when unknown. `<command> claude --resume` reopens the session there when the folder
   * still exists and still resolves to this project, else in `projectFolder`.
   */
  readonly cwd?: string | null;
}

/**
 * `GET /v1/code/projects/:projectId/claude-context`: the person's always-present memory block for Claude Code in this
 * project (their pinned notes, working style, the project's summary, the workspace brief and one line per machine they
 * reach), as a Claude Code `SessionStart` hook adds it (`<command> claude hook session-start`). `context: null`: no
 * memory here (no notes yet, or memory is off).
 */
/**
 * The query of `getClaudeCodeContext`: where the run works in the project (`focusPath`, root-relative, as the link
 * resolver gives it for the folder `claude` started in). The confirmed area holding it scopes the memory block, so a
 * sibling area's pinned notes stay out. Absent: the whole project.
 */
export interface GetClaudeCodeContextQuery {
  readonly focusPath?: string;
}

export interface GetClaudeCodeContextResult {
  readonly projectId: Id;
  readonly context: string | null;
}

/**
 * `POST /v1/code/projects/:projectId/claude-code-sessions/sync`: reads the Claude Code transcripts under the person's
 * Claude accounts' folders now (the app also does every few seconds on its own) and answers the sessions that gained
 * turns: a session started in a terminal is a session of its project here, with its transcript.
 */
export interface SyncClaudeCodeSessionsResult {
  readonly sessions: readonly {
    readonly sessionId: Id;
    readonly turns: number;
    /** True: the session was made in this pass (Claude Code run in a terminal, now a session here). */
    readonly created: boolean;
  }[];
}

/** Nothing to choose: the project is in the path. */
export type SyncClaudeCodeSessionsRequest = Readonly<Record<string, never>>;

/**
 * A folder on the person's machine linked to a project (cc/areas-link, 2026-11-21): a checkout worked on in
 * place, or a promoted area's folder inside one. The link resolver (`@cuckcode/agent-runtime/areas` ›
 * `resolveFolderLink`) walks these: an exact link, then the nearest linked folder above, then a worktree's main
 * checkout. Transcripts Claude Code wrote in a linked folder (or below it, or in a worktree of it) become sessions of
 * the project.
 */
export interface CodeFolderLink {
  readonly projectId: Id;
  /** An absolute folder, as the machine's `realpath` gives it. */
  readonly folder: string;
  readonly createdAt: IsoTimestamp;
}

/** `GET /v1/code/folder-links`: the person's linked folders, newest first. */
export interface CodeFolderLinkList {
  readonly links: readonly CodeFolderLink[];
}

/** `PUT /v1/code/projects/:projectId/folder-links`: links (or moves) a folder to this project. */
export interface PutCodeFolderLinkRequest {
  readonly folder: string;
}

/**
 * `POST /v1/code/projects/:projectId/claude-transcripts`: a Claude Code run in a folder of this project (its
 * SessionStart or SessionEnd hook, written by `<command> claude setup` with the person's consent for this project)
 * names its transcript file, so the app reads exactly that file into a session of the project, with the run's focus
 * and area. Registering again changes nothing.
 */
export interface RegisterClaudeTranscriptRequest {
  /** Claude Code's own session id (`session_id` of the hook input). */
  readonly engineSessionId: string;
  /** The transcript file (`transcript_path` of the hook input): absolute, `.jsonl`. */
  readonly transcriptPath: string;
  /** Where Claude Code runs (`cwd` of the hook input). */
  readonly cwd: string;
  /** The folder relative to the project's root (the resolver's focus); absent or null: the root. */
  readonly focusPath?: string | null;
}

export interface RegisterClaudeTranscriptResult {
  /** The session the transcript already is here, or null until its first turn finishes. */
  readonly sessionId: Id | null;
  /** The confirmed area holding the focus, or null. */
  readonly areaId: Id | null;
}

/**
 * The person's projectless chats (2026-11-24): agent sessions with no project, newest first, open ones only. Each
 * is a separate chat with its own history; none has a folder, git or sandbox (`CodeSession.projectless`). They live in
 * the person's hidden chats container (its id is each session's `projectId`), which is never listed among projects.
 */
export interface ListProjectlessChatsResult {
  readonly chats: readonly CodeSession[];
}

/** `POST /v1/code/chats`: a new projectless chat (never a Scratch project). */
export interface StartProjectlessChatRequest {
  readonly title?: string;
  /** Default: Ask first. `bypass` only where the server allows it. */
  readonly permissionMode?: PermissionMode;
  /** The chat's settings from its start (`CodeSession`'s; `temporary` only here). Absent: none, memory on, kept. */
  readonly assistantId?: Id | null;
  readonly knowledgeBaseIds?: readonly Id[];
  readonly useMemory?: boolean;
  readonly temporary?: boolean;
  /** The model its turns ask for (`CodeSession.modelId`: the Chat tab's New chat pick); absent or null: the defaults. */
  readonly modelId?: Id | null;
}

/**
 * `POST /v1/code/chats/:sessionId/move` ("Move into a project…"): the chat's session, with its whole history, moves
 * into an existing project the person may work in (`to: 'project'`), or into a new personal project made for it the
 * way a Scratch promotion makes one (`to: 'new'`, an empty folder named after the project). It then has the project's
 * folder, files, git and sandbox like any session there, and leaves the Chats list. Refused while it answers.
 */
export type MoveProjectlessChatRequest =
  { readonly to: 'project'; readonly projectId: Id } | { readonly to: 'new'; readonly name: string };

/** One pinned session in the Code tab's Pinned section: the session and where it lives. */
export interface PinnedCodeSession {
  readonly session: CodeSession;
  /** Its project's name (the person's own text); null for a projectless chat (`session.projectless`). */
  readonly projectName: string | null;
}

/**
 * `GET /v1/code/sessions/pinned`: the person's open pinned sessions ACROSS projects and their projectless chats, the
 * newest pin first (at most 100). A pin in a project the person can no longer see is left out.
 */
export interface ListPinnedCodeSessionsResult {
  readonly sessions: readonly PinnedCodeSession[];
}

// ── Ultrareview ──────────────────────────────────────────────────────────────────────────────────

/**
 * Claude Code's Ultrareview on a session that runs on Claude Code here (2026-11-28: a Claude Code session in this
 * app has): `claude ultrareview`, a deep multi-agent review in
 * Anthropic's cloud, run in the project's folder as the session's Claude account. It takes 5 to 15 minutes; each
 * account has 3 free runs, then each run is billed to that account's usage credits ($5 to $25). A run that started
 * counts as a run even when it fails, and one that is stopped returns nothing.
 *
 * `running` while `claude ultrareview` waits for the cloud; `done` when it exited 0 (with or without findings);
 * `failed` when it did not launch, errored, timed out, was stopped, or the server restarted during it.
 */
export type CodeUltrareviewState = 'running' | 'done' | 'failed';
export const CODE_ULTRAREVIEW_STATES = ['running', 'done', 'failed'] as const satisfies readonly CodeUltrareviewState[];

/** A pull request on github.com, by number: what `claude ultrareview <number>` reviews. */
export const CODE_ULTRAREVIEW_PR_PATTERN = /^[1-9]\d{0,8}$/;
/**
 * A base branch, tag or commit (`origin/main`, `v1.2`, a commit id): letters, digits and `._/-`, starting with a letter
 * or digit, never all digits (that is a pull request), never `..`, `//`, a `/.` part, or ending in `/`, `.` or `.lock`.
 * Stricter than git on purpose: the target is passed as one argument, and nothing else may look like a flag.
 */
export const CODE_ULTRAREVIEW_REF_PATTERN =
  /^(?!\d+$)(?!.*\.\.)(?!.*\/\/)(?!.*\/\.)(?!.*\/$)(?!.*\.$)(?!.*\.lock$)[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;
/** The most findings a review answers with (the rest are counted in `findingsTotal`). */
export const MAX_ULTRAREVIEW_FINDINGS = 200;

/** One verified finding, as the review's `bugs.json` names it (read defensively: every field but the title may be absent). */
export interface CodeUltrareviewFinding {
  /** The file it is in, root-relative as the review wrote it, or null. */
  readonly file: string | null;
  /** The line it starts at, or null. */
  readonly line: number | null;
  /** The review's own word for how bad it is (data, shown as given), or null. */
  readonly severity: string | null;
  /** Its one line; empty when the review gave none (the page says "Untitled finding"). */
  readonly title: string;
  /** Its explanation, or null. */
  readonly description: string | null;
}

/** A session's Ultrareview: the latest one it started (one runs at a time per session). */
export interface CodeUltrareview {
  readonly id: Id;
  readonly sessionId: Id;
  /** What it reviews: null (the branch against its default branch, uncommitted changes included), a PR number, or a base. */
  readonly target: string | null;
  readonly state: CodeUltrareviewState;
  readonly startedAt: IsoTimestamp;
  readonly endedAt: IsoTimestamp | null;
  /** Its findings once `done` and read (at most `MAX_ULTRAREVIEW_FINDINGS`); null while running, failed, or unread. */
  readonly findings: readonly CodeUltrareviewFinding[] | null;
  /** How many findings its payload held (more than `findings.length` when capped); 0 while there are none. */
  readonly findingsTotal: number;
  /** What it printed (`--json`), capped, when it is done but the findings could not be read from it; else null. */
  readonly raw: string | null;
  /** Why it failed, said plainly; null unless `failed`. */
  readonly error: string | null;
  /** Its exit code (0 done; 1 failed, refused or timed out; 130 interrupted), or null while running or when stopped. */
  readonly exitCode: number | null;
  /** The end of what it printed on stderr (its progress and errors), scrubbed; null unless `failed`. */
  readonly stderrTail: string | null;
}

/** POST …/ultrareview: starts one. `target` absent or null: the session's branch against its default branch. */
export interface StartCodeUltrareviewRequest {
  /** A PR number (`CODE_ULTRAREVIEW_PR_PATTERN`) or a base branch or commit (`CODE_ULTRAREVIEW_REF_PATTERN`). */
  readonly target?: string | null;
}

/** The review just started (`running`), answered at once: it goes on without the request. */
export type StartCodeUltrareviewResult = CodeUltrareview;

/** GET …/ultrareview: the session's latest review, or null when it never ran one. */
export interface GetCodeUltrareviewResult {
  readonly sessionId: Id;
  readonly review: CodeUltrareview | null;
}

// ── The chat strip ───────────────────────────────────────────────────────────────────────────────

/**
 * The resource of a realtime `resource.changed` that tells the person's open pages their chat strip changed (a chat
 * started or stopped running, began or stopped waiting on them, got a new reply, was seen on another device). A hint:
 * the page asks `listCodeChatStrip` again. Sent only to the chats' person.
 */
export const CODE_CHATS_RESOURCE = 'code-chats';

/**
 * The states a chat in the strip can be in, in the strip's order: `running` (a reply is being written), `waiting` (its
 * reply waits on the person: a question, an approval, an edit to review), `idle`. A server may send a state this app
 * does not know (a newer one): `CodeChatStripEntry.status` is any string, and an unknown one sorts last.
 */
export const CODE_CHAT_STRIP_STATUSES = ['running', 'waiting', 'idle'] as const;
export type CodeChatStripStatus = (typeof CODE_CHAT_STRIP_STATUSES)[number];

/**
 * One chat in the Code tab's chat strip: a session the person can open, in a project or projectless. Built from the
 * session's summary row alone (never its messages).
 */
export interface CodeChatStripEntry {
  readonly sessionId: Id;
  /** Its project, or the person's hidden chats container for a projectless chat (`projectless`). */
  readonly projectId: Id;
  /** The project's name (the person's own text); null for a projectless chat. */
  readonly projectName: string | null;
  readonly projectless: boolean;
  /** The session's title (the person's own text; may be empty). */
  readonly title: string;
  /** One of `CODE_CHAT_STRIP_STATUSES`, or a state a newer server knows (it sorts last). */
  readonly status: string;
  /** When its newest reply ended (or, before any, when it started): the strip's recency. */
  readonly activityAt: IsoTimestamp;
  /** Something happened in it (a reply ended) since the person last opened it, on any device. */
  readonly unseen: boolean;
}

/** Where a chat sits in the strip by its state: running, then waiting, then idle, then any state this app does not know. */
export function chatStripRank(status: string): number {
  const index = (CODE_CHAT_STRIP_STATUSES as readonly string[]).indexOf(status);
  return index === -1 ? CODE_CHAT_STRIP_STATUSES.length : index;
}

/**
 * The strip's order (the server's and the page's): running chats, then chats waiting on the person, then the rest, each
 * group the newest activity first (ties: the larger id first, so the order is total). Returns a new array.
 */
export function orderChatStrip<T extends Pick<CodeChatStripEntry, 'status' | 'activityAt' | 'sessionId'>>(
  chats: readonly T[],
): T[] {
  return [...chats].sort(
    (a, b) =>
      chatStripRank(a.status) - chatStripRank(b.status) ||
      (a.activityAt < b.activityAt ? 1 : a.activityAt > b.activityAt ? -1 : 0) ||
      (a.sessionId < b.sessionId ? 1 : a.sessionId > b.sessionId ? -1 : 0),
  );
}

/** `GET /v1/code/chat-strip`: `limit` chats (1–100, default 20); `before` continues after the last page. */
export interface ListCodeChatStripQuery {
  readonly limit?: number;
  readonly before?: Cursor;
}

/**
 * The person's open chats, across projects and their projectless chats: on the first page every running chat, then
 * every chat waiting on the person (all of them, even past `limit`), then the rest, the newest activity first
 * (`before` pages continue the rest). `total`: how many open chats the person has in all.
 */
export interface ListCodeChatStripResult {
  readonly chats: readonly CodeChatStripEntry[];
  readonly total: number;
  /** Where the next page starts; null at the end. */
  readonly nextCursor: Cursor | null;
}

/** `POST /v1/code/sessions/:sessionId/seen`: the person has seen the session as it is now (on every device). */
export interface MarkCodeSessionSeenResult {
  readonly sessionId: Id;
  readonly seenAt: IsoTimestamp;
}

/**
 * One Claude account a chat may run its Claude Code turns as (`GetCodeSessionClaudeAccountsResult`): its label and
 * kind (never a sign-in or a key hint), and whether it can answer now. `out`: it hit its usage limit (or another
 * limit) and is held until `until`; `until` null: held with no known end (over its budget). `revoked`: only ever the
 * project's own account (a revoked one is never offered): a chat that follows it is refused until it picks another.
 */
export interface CodeSessionClaudeAccount {
  readonly id: Id;
  readonly label: string;
  /**
   * `claude-subscription` (a flat price) or `api-key` (the person's own key: billed); `chatgpt-subscription` (a flat
   * price) when the same picker lists a Codex chat's accounts (../../../server/features/accounts/codex.ts).
   */
  readonly kind: 'claude-subscription' | 'api-key' | 'chatgpt-subscription';
  readonly state: 'active' | 'out' | 'revoked';
  readonly until: IsoTimestamp | null;
  /**
   * The UTC instant the account's automation hold lifts (its usage reset), for AUTOMATION only (cycling, recovery):
   * null means unknown or unavailable to automation while manual use remains allowed; absent means no automation
   * hold, or an older server without the field.
   */
  readonly automationResetsAt?: IsoTimestamp | null;
}

/**
 * `GET /v1/code/sessions/:sessionId/claude-accounts` (2026-11-29): the Claude accounts this chat's Claude Code turns may
 * run as, for the signed-in person in the chat's project.
 *
 *  - `accounts`: the person's own Claude subscriptions (not revoked), then their own Anthropic API keys (not revoked;
 *    2026-12-09): a chat on a key runs Claude Code on it, billed to it. Never another person's account or an
 *    organisation's key.
 *  - `project`: the account the project names for the person (its own assignment, else their app default), as the
 *    chat runs when it has no pick; null: none.
 *  - `picked`: the chat's own pick (`CodeSession.claudeAccountId`); null: it follows `project`.
 *
 * The pick is set with `updateCodeSession { claudeAccountId }`, refused when it is not in `accounts`; a turn running
 * then keeps its account, and the next one runs as the pick, its Claude Code conversation carried over.
 */
export interface GetCodeSessionClaudeAccountsResult {
  readonly sessionId: Id;
  readonly project: CodeSessionClaudeAccount | null;
  readonly picked: Id | null;
  readonly accounts: readonly CodeSessionClaudeAccount[];
}

/**
 * One Claude Code conversation a chat on Claude Code has run in (`listCodeSessionClaudeConversations`;
 * 2026-12-12: a chat kept starting fresh from a summary while its real conversation was intact): when it last ran,
 * how many of the chat's turns ran in it, whether its next turn continues it, and whether it can be continued here.
 */
export interface CodeSessionClaudeConversation {
  /** Claude Code's own id for the conversation. */
  readonly engineSessionId: string;
  readonly lastAt: IsoTimestamp;
  readonly turns: number;
  /** The chat's next turn continues this one. */
  readonly current: boolean;
  /** Its transcript is on this server under one of the chat's Claude accounts. */
  readonly available: boolean;
}

export interface ListCodeSessionClaudeConversationsResult {
  readonly sessionId: Id;
  /** Newest first. */
  readonly conversations: readonly CodeSessionClaudeConversation[];
}

/** Continue this earlier conversation at its end from the chat's next turn (`continueCodeSessionClaudeConversation`). */
export interface ContinueCodeSessionClaudeConversationRequest {
  readonly engineSessionId: string;
}

/** The harnesses whose chats pick an API account per platform (`getCodeSessionAccountPicks`). */
export const ACCOUNT_PICK_HARNESSES = ['cuck-code', 'opencode', 'codex'] as const;
export type AccountPickHarness = (typeof ACCOUNT_PICK_HARNESSES)[number];

/** One platform's accounts a chat may use, and the one it picked (null: none). */
export interface CodeSessionPlatformAccounts {
  readonly vendor: ModelVendor;
  readonly accounts: readonly CodeSessionClaudeAccount[];
  readonly picked: Id | null;
}

/**
 * `GET /v1/code/sessions/:sessionId/account-picks` (2026-12-09): the API accounts this chat may pick, per
 * platform, on the harness it runs on now (`harness`; null: one that picks its accounts elsewhere, Claude Code's
 * `getCodeSessionClaudeAccounts`, or none).
 *
 *  - This app's agent (`cuck-code`): each platform with more than one API key the person may use (their own, their
 *    organisation's open to them; never a subscription). A pick: that platform's models run on it in this chat, and
 *    only on it (one that cannot answer is said, never replaced by another key); none: the project's pool, as before.
 *  - OpenCode: each platform OpenCode takes with an account of the person's. With picks (one per platform) the chat
 *    runs on ONLY those accounts and its model list is theirs; none: every account, as before.
 *
 * Set with `updateCodeSession { accountPick }`; a turn reads them when it starts.
 */
export interface GetCodeSessionAccountPicksResult {
  readonly sessionId: Id;
  readonly harness: AccountPickHarness | null;
  readonly platforms: readonly CodeSessionPlatformAccounts[];
}

/** One platform's pick on one harness (`UpdateCodeSessionRequest.accountPick`); `accountId` null drops it. */
export interface CodeSessionAccountPick {
  readonly harness: AccountPickHarness;
  readonly vendor: ModelVendor;
  readonly accountId: Id | null;
}

// ── archive, the Trash and clear ──────────────────────────────────────────────────────────────────

/** Where put-away sessions are found: the Archived list, or the Trash. */
export type CodeShelf = 'archived' | 'trash';
export const CODE_SHELVES = ['archived', 'trash'] as const satisfies readonly CodeShelf[];
/** How long a deleted session stays in the Trash before it is purged for good. */
export const CODE_TRASH_DAYS = 30;

/** `GET /v1/code/shelf`: which list. */
export interface ListCodeShelfQuery {
  readonly shelf: CodeShelf;
}

/** One put-away session: the session, where it lived, and (in the Trash) when it goes for good. */
export interface CodeShelfEntry {
  readonly session: CodeSession;
  /** Its project's name (the person's own text); null for a projectless chat (`session.projectless`). */
  readonly projectName: string | null;
  /** In the Trash: when it is purged. Null on the Archived list. */
  readonly purgeAt: IsoTimestamp | null;
}

/**
 * The person's archived sessions (the newest archived first) or the sessions in their Trash (the newest deleted
 * first), across projects and their projectless chats, at most 200. One in a project they can no longer see is left
 * out.
 */
export interface ListCodeShelfResult {
  readonly shelf: CodeShelf;
  readonly entries: readonly CodeShelfEntry[];
}

/**
 * "Delete forever" (`DELETE /v1/code/trash/:sessionId`) and "Empty trash" (`DELETE /v1/code/trash`): the sessions
 * leave the Trash now and are purged in the background (their turns, events, cards, resume ids, folders and Claude
 * Code transcripts). The AI ledger and the data trail keep their rows, and what the memory learned stays. `purged`:
 * how many sessions.
 */
export interface PurgeCodeSessionsResult {
  readonly purged: number;
}

/**
 * One of a chat's timers (2026-12-11; server/features/schedules/timers.ts): its agent set it with set_timer; when it
 * goes off, a turn of the chat starts in the background with its message.
 */
export interface CodeSessionTimer {
  readonly id: Id;
  readonly label: string;
  /** What the agent set it to do. */
  readonly message: string;
  /** Null: it goes off once. */
  readonly everyMinutes: number | null;
  /** How many times it goes off in all; null: until cancelled. */
  readonly times: number | null;
  readonly fired: number;
  /** When it goes off next; null once it ended or was cancelled. */
  readonly nextAt: IsoTimestamp | null;
  readonly state: 'running' | 'ended' | 'cancelled';
  readonly createdAt: IsoTimestamp;
}

/** A chat's timers: the running ones (soonest first), then the latest ended or cancelled. */
export interface ListCodeSessionTimersResult {
  readonly timers: readonly CodeSessionTimer[];
}

/** The chat's timers after the cancel. */
export interface CancelCodeSessionTimerResult {
  readonly timers: readonly CodeSessionTimer[];
}

// @gen:types

export const codeApi = defineApi({
  endpoints: {
    listCodeProjects: endpoint
      .get('/v1/code/projects')
      .query<ListCodeProjectsQuery>()
      .returns<CursorPage<CodeProject>>(),
    createCodeProject: endpoint.post('/v1/code/projects').body<CreateCodeProjectRequest>().returns<CodeProject>(),
    /** Opens a project (marks `lastOpenedAt`). */
    getCodeProject: endpoint.get('/v1/code/projects/:projectId').returns<CodeProject>(),
    updateCodeProject: endpoint
      .patch('/v1/code/projects/:projectId')
      .body<UpdateCodeProjectRequest>()
      .returns<CodeProject>(),
    listCodeTree: endpoint.get('/v1/code/projects/:projectId/tree').query<CodeTreeQuery>().returns<CodeTreeListing>(),
    readCodeFile: endpoint.get('/v1/code/projects/:projectId/file').query<CodeFileQuery>().returns<CodeFile>(),
    /** A file's raw bytes (a Blob on the client; HTTP `Range` served), for the viewers of images, media and models. */
    readCodeFileBytes: endpoint
      .get('/v1/code/projects/:projectId/file-bytes')
      .query<CodeFileBytesQuery>()
      .returns<Blob>(),
    writeCodeFile: endpoint
      .put('/v1/code/projects/:projectId/file')
      .body<WriteCodeFileRequest>()
      .returns<CodeFileWritten>(),
    createCodeFolder: endpoint
      .post('/v1/code/projects/:projectId/folders')
      .body<CreateCodeFolderRequest>()
      .returns<CodeFolderCreated>(),
    placeCodeUpload: endpoint
      .post('/v1/code/projects/:projectId/uploads')
      .body<PlaceCodeUploadRequest>()
      .returns<CodeUploadPlaced>(),
    searchCode: endpoint
      .get('/v1/code/projects/:projectId/search')
      .query<CodeSearchQuery>()
      .returns<CodeSearchResult>(),
    getCodeGitStatus: endpoint.get('/v1/code/projects/:projectId/git/status').returns<GitStatusOutput>(),
    getCodeGitDiff: endpoint
      .get('/v1/code/projects/:projectId/git/diff')
      .query<CodeDiffQuery>()
      .returns<GitDiffOutput>(),
    commitCode: endpoint
      .post('/v1/code/projects/:projectId/git/commits')
      .body<CommitCodeRequest>()
      .returns<GitCommitOutput>(),
    listCodeCommits: endpoint
      .get('/v1/code/projects/:projectId/git/commits')
      .query<CodeCommitQuery>()
      .returns<CursorPage<GitCommit>>(),
    listCodeBranches: endpoint.get('/v1/code/projects/:projectId/git/branches').returns<GitBranchListOutput>(),
    createCodeBranch: endpoint
      .post('/v1/code/projects/:projectId/git/branches')
      .body<CreateCodeBranchRequest>()
      .returns<GitBranchOutput>(),
    switchCodeBranch: endpoint
      .post('/v1/code/projects/:projectId/git/switch')
      .body<SwitchCodeBranchRequest>()
      .returns<GitBranchOutput>(),
    openCodeTerminal: endpoint
      .post('/v1/code/projects/:projectId/terminals')
      .body<OpenCodeTerminalRequest>()
      .returns<CodeTerminal>(),
    closeCodeTerminal: endpoint.delete('/v1/code/projects/:projectId/terminals/:terminalId').returns<CodeTerminal>(),
    startCodeTestRun: endpoint
      .post('/v1/code/projects/:projectId/test-runs')
      .body<StartCodeTestRunRequest>()
      .returns<CodeTestRun>(),
    getCodeTestRun: endpoint.get('/v1/code/projects/:projectId/test-runs/:runId').returns<CodeTestRun>(),
    cancelCodeTestRun: endpoint.post('/v1/code/projects/:projectId/test-runs/:runId/cancel').returns<CodeTestRun>(),
    getCodeDiagnostics: endpoint
      .get('/v1/code/projects/:projectId/diagnostics')
      .query<CodeDiagnosticsQuery>()
      .returns<CodeDiagnostics>(),
    listCodeSessions: endpoint
      .get('/v1/code/projects/:projectId/sessions')
      .query<PageQuery>()
      .returns<CursorPage<CodeSession>>(),
    startCodeSession: endpoint
      .post('/v1/code/projects/:projectId/sessions')
      .body<StartCodeSessionRequest>()
      .returns<CodeSession>(),
    getCodeSession: endpoint.get('/v1/code/sessions/:sessionId').returns<CodeSession>(),
    updateCodeSession: endpoint
      .patch('/v1/code/sessions/:sessionId')
      .body<UpdateCodeSessionRequest>()
      .returns<CodeSession>(),
    /**
     * Delete: moves the session to the Trash (2026-12-02): hidden from every read at once, restorable for
     * `CODE_TRASH_DAYS` (`restoreCodeSession`), then purged. Refused while it answers (stop it first) and while a
     * Chat-tab chat uses it (delete that chat instead).
     */
    deleteCodeSession: endpoint.delete('/v1/code/sessions/:sessionId').returns<null>(),
    /**
     * The session's messages a page at a time (newest first; `before` for older pages), bounded by `limit` and by size
     * (a page of a long session holds fewer turns than `limit` asks for, and `prevCursor` continues it). A saved
     * reply's long tool arguments, results and reasoning are previews (`MessagePart.clipped`; `getCodeSessionMessage`
     * answers them whole); the reply running now ends the newest page, whole.
     */
    listCodeSessionMessages: endpoint
      .get('/v1/code/sessions/:sessionId/messages')
      .query<PageQuery>()
      .returns<CursorPage<Message>>(),
    /** The agent's reply, streamed like chat (StreamEvents, plus `tool.request` for client-hosted sessions). */
    sendCodeMessage: endpoint.post('/v1/code/sessions/:sessionId/messages').body<SendCodeMessageRequest>().streams(),
    /** A message sent while the reply runs: it lands between the reply's steps (`SteerCodeMessageRequest`). */
    steerCodeMessage: endpoint
      .post('/v1/code/sessions/:sessionId/steers')
      .body<SteerCodeMessageRequest>()
      .returns<SteerCodeMessageResult>(),
    cancelCodeMessage: endpoint.post('/v1/code/sessions/:sessionId/messages/:messageId/cancel').internal<null>(),
    respondCodePermission: endpoint
      .post('/v1/code/sessions/:sessionId/permissions/:requestId')
      .body<RespondCodePermissionRequest>()
      .returns<PermissionRequestPart>(),
    decideCodeEdit: endpoint
      .post('/v1/code/sessions/:sessionId/edits/:editId')
      .body<DecideCodeEditRequest>()
      .returns<FileEditPart>(),
    reviewCodeHunk: endpoint
      .post('/v1/code/sessions/:sessionId/reviews/:partId')
      .body<ReviewCodeHunkRequest>()
      .returns<ReviewHunkPart>(),
    restoreCodeCheckpoint: endpoint
      .post('/v1/code/sessions/:sessionId/checkpoints/:checkpointId/restore')
      .returns<RestoreCodeCheckpointResult>(),
    submitCodeToolResult: endpoint
      .post('/v1/code/sessions/:sessionId/tool-results')
      .body<SubmitCodeToolResultRequest>()
      .returns<null>(),
    /** Back to before a turn: its checkpoint restores the files; it and every later turn leave the conversation. */
    rewindCodeSession: endpoint
      .post('/v1/code/sessions/:sessionId/messages/:messageId/rewind')
      .body<RewindCodeSessionRequest>()
      .returns<RewindCodeSessionResult>(),
    /**
     * Shows another version of a message (`Message.versions` on the person's words, ids `<turn>:in`: an Edit, a Resend
     * or a Regenerate is a rewind and a send, so the version it replaced stays) with the conversation that followed it,
     * in place of the version on show. 409 while a reply runs or the session is open in its terminal.
     */
    switchCodeMessageVersion: endpoint
      .post('/v1/code/sessions/:sessionId/messages/:messageId/show')
      .returns<SwitchCodeMessageVersionResult>(),
    /** Compacts the conversation now: one summary of all but the newest turns (409 while a reply is running). */
    compactCodeSession: endpoint
      .post('/v1/code/sessions/:sessionId/compact')
      .body<CompactCodeSessionRequest>()
      .returns<CompactCodeSessionResult>(),
    /** What the session's next turn starts with (instructions, memory, the family preamble, a summary, the tools). */
    getCodeSessionContext: endpoint.get('/v1/code/sessions/:sessionId/context').returns<CodeStartingContext>(),
    listCodeFiles: endpoint.get('/v1/code/projects/:projectId/files').query<CodeFilesQuery>().returns<CodeFileList>(),
    listCodeProjectSecrets: endpoint.get('/v1/code/projects/:projectId/secrets').returns<ProjectSecretList>(),
    /** The project's network setting and the newest requests its sandbox made through the egress proxy (A4b.3). */
    listCodeProjectEgress: endpoint.get('/v1/code/projects/:projectId/egress').returns<CodeProjectEgress>(),
    putCodeProjectSecret: endpoint
      .put('/v1/code/projects/:projectId/secrets/:name')
      .body<PutProjectSecretRequest>()
      .returns<ProjectSecret>(),
    deleteCodeProjectSecret: endpoint.delete('/v1/code/projects/:projectId/secrets/:name').returns<null>(),
    listOrgSecrets: endpoint.get('/v1/code/org-secrets').returns<ProjectSecretList>(),
    putOrgSecret: endpoint.put('/v1/code/org-secrets/:name').body<PutProjectSecretRequest>().returns<ProjectSecret>(),
    deleteOrgSecret: endpoint.delete('/v1/code/org-secrets/:name').returns<null>(),
    getCodeProjectBackup: endpoint.get('/v1/code/projects/:projectId/backup').returns<CodeProjectBackup>(),
    checkCodeProjectBackup: endpoint.post('/v1/code/projects/:projectId/backup/check').returns<CodeProjectBackup>(),
    getCodeBackupSettings: endpoint.get('/v1/code/backups/settings').returns<CodeBackupSettings>(),
    updateCodeBackupSettings: endpoint
      .put('/v1/code/backups/settings')
      .body<UpdateCodeBackupSettingsRequest>()
      .returns<CodeBackupSettings>(),
    /**
     * The session's crew (A2.7): every subagent its agent started, nested ones included, as their cards draw them;
     * live changes arrive as `code.crew` realtime events. Empty while the session runs none.
     */
    listCodeSubagents: endpoint.get('/v1/code/sessions/:sessionId/subagents').returns<SubagentList>(),
    actOnCodeSubagent: endpoint
      .post('/v1/code/sessions/:sessionId/subagents/:subagentId')
      .body<ActOnCodeSubagentRequest>()
      .returns<SubagentNode>(),
    /** Where the project's information went (A4b.5): the data trail beside the blocks that apply here. */
    getCodeProjectDataTrail: endpoint.get('/v1/code/projects/:projectId/data-trail').returns<CodeProjectDataTrail>(),
    /** Replaces the project's own blocks (A4b.4); its managers only. */
    updateCodeProjectBlocks: endpoint
      .put('/v1/code/projects/:projectId/blocks')
      .body<UpdateGovernanceBlocksRequest>()
      .returns<CodeProjectDataTrail>(),
    getCodeSessionRunsOn: endpoint.get('/v1/code/sessions/:sessionId/runs-on').returns<CodeSessionRunsOn>(),
    getCodeSessionPeerFolders: endpoint
      .get('/v1/code/sessions/:sessionId/runs-on/folders')
      .query<CodeSessionPeerFoldersQuery>()
      .returns<CodeSessionPeerFolderList>(),
    setCodeSessionRunsOn: endpoint
      .patch('/v1/code/sessions/:sessionId/runs-on')
      .body<SetCodeSessionRunsOnRequest>()
      .returns<CodeSessionRunsOn>(),
    /** What deleting the project would do and what stops it now (running sessions), for the confirm. */
    getCodeProjectDeletion: endpoint.get('/v1/code/projects/:projectId/deletion').returns<CodeProjectDeletion>(),
    /**
     * Deletes the project: its sessions, checkpoints, terminals and records, and its folder when it is inside the
     * projects folder (`files`); unlinked from its hub job first. Refused (`conflict`) while a session runs.
     */
    deleteCodeProject: endpoint.delete('/v1/code/projects/:projectId').returns<CodeProjectDeleted>(),
    getCodeSessionClaudeCode: endpoint
      .get('/v1/code/sessions/:sessionId/claude-code')
      .returns<GetCodeSessionClaudeCodeResult>(),
    getClaudeCodeContext: endpoint
      .get('/v1/code/projects/:projectId/claude-context')
      .query<GetClaudeCodeContextQuery>()
      .returns<GetClaudeCodeContextResult>(),
    syncClaudeCodeSessions: endpoint
      .post('/v1/code/projects/:projectId/claude-code-sessions/sync')
      .body<SyncClaudeCodeSessionsRequest>()
      .returns<SyncClaudeCodeSessionsResult>(),
    listCodeFolderLinks: endpoint.get('/v1/code/folder-links').returns<CodeFolderLinkList>(),
    putCodeFolderLink: endpoint
      .put('/v1/code/projects/:projectId/folder-links')
      .body<PutCodeFolderLinkRequest>()
      .returns<CodeFolderLink>(),
    registerClaudeTranscript: endpoint
      .post('/v1/code/projects/:projectId/claude-transcripts')
      .body<RegisterClaudeTranscriptRequest>()
      .returns<RegisterClaudeTranscriptResult>(),
    listProjectlessChats: endpoint.get('/v1/code/chats').returns<ListProjectlessChatsResult>(),
    startProjectlessChat: endpoint.post('/v1/code/chats').body<StartProjectlessChatRequest>().returns<CodeSession>(),
    moveProjectlessChat: endpoint
      .post('/v1/code/chats/:sessionId/move')
      .body<MoveProjectlessChatRequest>()
      .returns<CodeSession>(),
    listPinnedCodeSessions: endpoint.get('/v1/code/sessions/pinned').returns<ListPinnedCodeSessionsResult>(),
    /** Every AI call made for one reply of the session (its info line): router, coder steps, reviewer, fallbacks. */
    getCodeMessageCalls: endpoint.get('/v1/code/sessions/:sessionId/messages/:messageId/calls').returns<MessageCalls>(),
    /**
     * Starts Claude Code's Ultrareview for a session on Claude Code here (billed to its account after 3 free runs):
     * refused off Claude Code, while a turn runs, while a review runs, and for a target that is not a PR or a ref.
     */
    startCodeUltrareview: endpoint
      .post('/v1/code/sessions/:sessionId/ultrareview')
      .body<StartCodeUltrareviewRequest>()
      .returns<StartCodeUltrareviewResult>(),
    /** The session's latest Ultrareview (its state, findings, or why it failed), or null. */
    getCodeUltrareview: endpoint.get('/v1/code/sessions/:sessionId/ultrareview').returns<GetCodeUltrareviewResult>(),
    /**
     * One saved message with every part whole: a page of `listCodeSessionMessages` carries a long tool call's
     * arguments, a tool's result and the model's reasoning as previews (`clipped`), and this answers them in full. A
     * reply is named by its id or its reply id, the person's words by `<turn id>:in`.
     */
    getCodeSessionMessage: endpoint.get('/v1/code/sessions/:sessionId/messages/:messageId').returns<Message>(),
    /**
     * The person's thumbs on a reply (its id or its reply id), as the Chat tab rates its replies (one chat, step 14c);
     * `value: null` clears it. Pages and the message whole carry it on the reply (`Message.feedback`). The person's
     * words take none (400), nor a reply still running (409).
     */
    setCodeMessageFeedback: endpoint
      .post('/v1/code/sessions/:sessionId/messages/:messageId/feedback')
      .body<SetMessageFeedbackRequest>()
      .returns<SetMessageFeedbackResult>(),
    /** The chat strip (`ListCodeChatStripResult`): running chats first, then those waiting on the person. */
    listCodeChatStrip: endpoint
      .get('/v1/code/chat-strip')
      .query<ListCodeChatStripQuery>()
      .returns<ListCodeChatStripResult>(),
    /** The person opened the session: its strip dot clears, here and on their other devices. */
    markCodeSessionSeen: endpoint.post('/v1/code/sessions/:sessionId/seen').returns<MarkCodeSessionSeenResult>(),
    getCodeSessionClaudeAccounts: endpoint
      .get('/v1/code/sessions/:sessionId/claude-accounts')
      .returns<GetCodeSessionClaudeAccountsResult>(),
    listCodeSessionClaudeConversations: endpoint
      .get('/v1/code/sessions/:sessionId/claude-conversations')
      .returns<ListCodeSessionClaudeConversationsResult>(),
    continueCodeSessionClaudeConversation: endpoint
      .post('/v1/code/sessions/:sessionId/claude-conversations')
      .body<ContinueCodeSessionClaudeConversationRequest>()
      .returns<ListCodeSessionClaudeConversationsResult>(),
    getCodeSessionAccountPicks: endpoint
      .get('/v1/code/sessions/:sessionId/account-picks')
      .returns<GetCodeSessionAccountPicksResult>(),
    /** The Archived list or the Trash (`ListCodeShelfResult`). */
    listCodeShelf: endpoint.get('/v1/code/shelf').query<ListCodeShelfQuery>().returns<ListCodeShelfResult>(),
    /** Restore: a session in the Trash comes back as it was (archived again when it was). */
    restoreCodeSession: endpoint.post('/v1/code/trash/:sessionId/restore').returns<CodeSession>(),
    /** "Delete forever": a session in the Trash goes now (not found for one not in the Trash). */
    purgeCodeSession: endpoint.delete('/v1/code/trash/:sessionId').returns<PurgeCodeSessionsResult>(),
    /** "Empty trash": every session in the person's Trash goes now. */
    emptyCodeTrash: endpoint.delete('/v1/code/trash').returns<PurgeCodeSessionsResult>(),
    /**
     * `/clear`: the same session with no history (refused while it answers, is open in its terminal or is archived).
     * Its turns stay in the transcript behind a divider (`CodeSession.clearedAt`) but leave every history a turn is
     * built from; Claude Code, Codex and OpenCode start a fresh conversation with no handoff. The worktree or lane stays.
     */
    clearCodeSession: endpoint.post('/v1/code/sessions/:sessionId/clear').returns<CodeSession>(),
    listCodeSessionTimers: endpoint.get('/v1/code/sessions/:sessionId/timers').returns<ListCodeSessionTimersResult>(),
    cancelCodeSessionTimer: endpoint
      .delete('/v1/code/sessions/:sessionId/timers/:timerId')
      .returns<CancelCodeSessionTimerResult>(),
    // @gen:endpoints
  },
  client: ({ request, stream }) => ({
    listCodeProjects: (query: ListCodeProjectsQuery, options?: RequestOptions) =>
      request('listCodeProjects', { query }, options),
    createCodeProject: (body: CreateCodeProjectRequest, options?: RequestOptions) =>
      request('createCodeProject', { body }, options),
    getCodeProject: (projectId: Id, options?: RequestOptions) =>
      request('getCodeProject', { path: { projectId } }, options),
    updateCodeProject: (projectId: Id, body: UpdateCodeProjectRequest, options?: RequestOptions) =>
      request('updateCodeProject', { path: { projectId }, body }, options),
    listCodeTree: (projectId: Id, query: CodeTreeQuery, options?: RequestOptions) =>
      request('listCodeTree', { path: { projectId }, query }, options),
    readCodeFile: (projectId: Id, query: CodeFileQuery, options?: RequestOptions) =>
      request('readCodeFile', { path: { projectId }, query }, options),
    readCodeFileBytes: (projectId: Id, query: CodeFileBytesQuery, options?: RequestOptions) =>
      request('readCodeFileBytes', { path: { projectId }, query }, options),
    writeCodeFile: (projectId: Id, body: WriteCodeFileRequest, options?: RequestOptions) =>
      request('writeCodeFile', { path: { projectId }, body }, options),
    createCodeFolder: (projectId: Id, body: CreateCodeFolderRequest, options?: RequestOptions) =>
      request('createCodeFolder', { path: { projectId }, body }, options),
    placeCodeUpload: (projectId: Id, body: PlaceCodeUploadRequest, options?: RequestOptions) =>
      request('placeCodeUpload', { path: { projectId }, body }, options),
    searchCode: (projectId: Id, query: CodeSearchQuery, options?: RequestOptions) =>
      request('searchCode', { path: { projectId }, query }, options),
    getCodeGitStatus: (projectId: Id, options?: RequestOptions) =>
      request('getCodeGitStatus', { path: { projectId } }, options),
    getCodeGitDiff: (projectId: Id, query: CodeDiffQuery, options?: RequestOptions) =>
      request('getCodeGitDiff', { path: { projectId }, query }, options),
    commitCode: (projectId: Id, body: CommitCodeRequest, options?: RequestOptions) =>
      request('commitCode', { path: { projectId }, body }, options),
    listCodeCommits: (projectId: Id, query: CodeCommitQuery, options?: RequestOptions) =>
      request('listCodeCommits', { path: { projectId }, query }, options),
    listCodeBranches: (projectId: Id, options?: RequestOptions) =>
      request('listCodeBranches', { path: { projectId } }, options),
    createCodeBranch: (projectId: Id, body: CreateCodeBranchRequest, options?: RequestOptions) =>
      request('createCodeBranch', { path: { projectId }, body }, options),
    switchCodeBranch: (projectId: Id, body: SwitchCodeBranchRequest, options?: RequestOptions) =>
      request('switchCodeBranch', { path: { projectId }, body }, options),
    openCodeTerminal: (projectId: Id, body: OpenCodeTerminalRequest, options?: RequestOptions) =>
      request('openCodeTerminal', { path: { projectId }, body }, options),
    closeCodeTerminal: (projectId: Id, terminalId: Id, options?: RequestOptions) =>
      request('closeCodeTerminal', { path: { projectId, terminalId } }, options),
    startCodeTestRun: (projectId: Id, body: StartCodeTestRunRequest, options?: RequestOptions) =>
      request('startCodeTestRun', { path: { projectId }, body }, options),
    getCodeTestRun: (projectId: Id, runId: Id, options?: RequestOptions) =>
      request('getCodeTestRun', { path: { projectId, runId } }, options),
    cancelCodeTestRun: (projectId: Id, runId: Id, options?: RequestOptions) =>
      request('cancelCodeTestRun', { path: { projectId, runId } }, options),
    getCodeDiagnostics: (projectId: Id, query: CodeDiagnosticsQuery, options?: RequestOptions) =>
      request('getCodeDiagnostics', { path: { projectId }, query }, options),
    listCodeSessions: (projectId: Id, query: PageQuery, options?: RequestOptions) =>
      request('listCodeSessions', { path: { projectId }, query }, options),
    startCodeSession: (projectId: Id, body: StartCodeSessionRequest, options?: RequestOptions) =>
      request('startCodeSession', { path: { projectId }, body }, options),
    getCodeSession: (sessionId: Id, options?: RequestOptions) =>
      request('getCodeSession', { path: { sessionId } }, options),
    updateCodeSession: (sessionId: Id, body: UpdateCodeSessionRequest, options?: RequestOptions) =>
      request('updateCodeSession', { path: { sessionId }, body }, options),
    deleteCodeSession: (sessionId: Id, options?: RequestOptions) =>
      request('deleteCodeSession', { path: { sessionId } }, options),
    listCodeSessionMessages: (sessionId: Id, query: PageQuery, options?: RequestOptions) =>
      request('listCodeSessionMessages', { path: { sessionId }, query }, options),
    /** Streams the agent's reply (lifecycle events and parts to `onEvent`, deltas to markdown.worker). */
    sendCodeMessage: (sessionId: Id, body: SendCodeMessageRequest, options: StreamOptions): StreamHandle =>
      stream({ kind: 'code', sessionId, request: body }, body.assistantClientMessageId, options),
    steerCodeMessage: (sessionId: Id, body: SteerCodeMessageRequest, options?: RequestOptions) =>
      request('steerCodeMessage', { path: { sessionId }, body }, options),
    respondCodePermission: (
      sessionId: Id,
      requestId: Id,
      body: RespondCodePermissionRequest,
      options?: RequestOptions,
    ) => request('respondCodePermission', { path: { sessionId, requestId }, body }, options),
    decideCodeEdit: (sessionId: Id, editId: Id, body: DecideCodeEditRequest, options?: RequestOptions) =>
      request('decideCodeEdit', { path: { sessionId, editId }, body }, options),
    reviewCodeHunk: (sessionId: Id, partId: Id, body: ReviewCodeHunkRequest, options?: RequestOptions) =>
      request('reviewCodeHunk', { path: { sessionId, partId }, body }, options),
    restoreCodeCheckpoint: (sessionId: Id, checkpointId: Id, options?: RequestOptions) =>
      request('restoreCodeCheckpoint', { path: { sessionId, checkpointId } }, options),
    submitCodeToolResult: (sessionId: Id, body: SubmitCodeToolResultRequest, options?: RequestOptions) =>
      request('submitCodeToolResult', { path: { sessionId }, body }, options),
    rewindCodeSession: (sessionId: Id, messageId: Id, body: RewindCodeSessionRequest = {}, options?: RequestOptions) =>
      request('rewindCodeSession', { path: { sessionId, messageId }, body }, options),
    switchCodeMessageVersion: (sessionId: Id, messageId: Id, options?: RequestOptions) =>
      request('switchCodeMessageVersion', { path: { sessionId, messageId } }, options),
    compactCodeSession: (sessionId: Id, body: CompactCodeSessionRequest, options?: RequestOptions) =>
      request('compactCodeSession', { path: { sessionId }, body }, options),
    getCodeSessionContext: (sessionId: Id, options?: RequestOptions) =>
      request('getCodeSessionContext', { path: { sessionId } }, options),
    /**
     * One entry point for every agent-part card (the library's part renderers call `onAction(action)`; the glue
     * calls this): a permission answer, an edit decision, a hunk's review or a checkpoint restore. `stop` answers
     * null — stopping is the reply stream's `cancel()`, which the glue holds.
     */
    actOnCodePart: async (
      sessionId: Id,
      action: AgentPartAction,
      options?: RequestOptions,
    ): Promise<CodePartActionResult> => {
      switch (action.kind) {
        case 'permission':
          return request(
            'respondCodePermission',
            { path: { sessionId, requestId: action.requestId }, body: { decision: action.decision } },
            options,
          );
        case 'edit':
          return request(
            'decideCodeEdit',
            {
              path: { sessionId, editId: action.editId },
              body: {
                ...(action.decision === undefined ? {} : { decision: action.decision }),
                ...(action.hunks === undefined ? {} : { hunks: action.hunks }),
              },
            },
            options,
          );
        case 'restore':
          return request('restoreCodeCheckpoint', { path: { sessionId, checkpointId: action.checkpointId } }, options);
        case 'stop':
          return Promise.resolve(null);
        case 'subagent':
          return request(
            'actOnCodeSubagent',
            { path: { sessionId, subagentId: action.subagentId }, body: { op: action.op } },
            options,
          );
        case 'review':
          return request(
            'reviewCodeHunk',
            {
              path: { sessionId, partId: action.partId },
              body: {
                verdict: action.verdict,
                ...(action.comment === undefined ? {} : { comment: action.comment }),
              },
            },
            options,
          );
        case 'answer':
          // The agent runtime's action (W2): its endpoint arrives with the sessions API (A2.3). Until then a card
          // offering it gets a refusal, never a silent success.
          return Promise.reject(new Error(`the ${action.kind} action has no endpoint yet`));
      }
    },
    listCodeFiles: (projectId: Id, query: CodeFilesQuery, options?: RequestOptions) =>
      request('listCodeFiles', { path: { projectId }, query }, options),
    /** Names and metadata of the project's secrets and the organisation's it inherits (A3.14); never a value. */
    listCodeProjectSecrets: (projectId: Id, options?: RequestOptions) =>
      request('listCodeProjectSecrets', { path: { projectId } }, options),
    /** What the project's sandbox may reach and what it asked for (newest first); never a path or a header. */
    listCodeProjectEgress: (projectId: Id, options?: RequestOptions) =>
      request('listCodeProjectEgress', { path: { projectId } }, options),
    /** Sets (or replaces) a project secret; the value is never returned. */
    putCodeProjectSecret: (projectId: Id, name: string, body: PutProjectSecretRequest, options?: RequestOptions) =>
      request('putCodeProjectSecret', { path: { projectId, name }, body }, options),
    deleteCodeProjectSecret: (projectId: Id, name: string, options?: RequestOptions) =>
      request('deleteCodeProjectSecret', { path: { projectId, name } }, options),
    /** The current organisation's secrets (names and metadata). */
    listOrgSecrets: (options?: RequestOptions) => request('listOrgSecrets', {}, options),
    putOrgSecret: (name: string, body: PutProjectSecretRequest, options?: RequestOptions) =>
      request('putOrgSecret', { path: { name }, body }, options),
    deleteOrgSecret: (name: string, options?: RequestOptions) =>
      request('deleteOrgSecret', { path: { name } }, options),
    /** The project's nightly bundles and its last restore check (A4b.7). */
    getCodeProjectBackup: (projectId: Id, options?: RequestOptions) =>
      request('getCodeProjectBackup', { path: { projectId } }, options),
    /** Runs the restore check now: the newest bundle cloned and compared ref by ref with the project. */
    checkCodeProjectBackup: (projectId: Id, options?: RequestOptions) =>
      request('checkCodeProjectBackup', { path: { projectId } }, options),
    getCodeBackupSettings: (options?: RequestOptions) => request('getCodeBackupSettings', {}, options),
    updateCodeBackupSettings: (body: UpdateCodeBackupSettingsRequest, options?: RequestOptions) =>
      request('updateCodeBackupSettings', { body }, options),
    listCodeSubagents: (sessionId: Id, options?: RequestOptions) =>
      request('listCodeSubagents', { path: { sessionId } }, options),
    actOnCodeSubagent: (sessionId: Id, subagentId: Id, body: ActOnCodeSubagentRequest, options?: RequestOptions) =>
      request('actOnCodeSubagent', { path: { sessionId, subagentId }, body }, options),
    /** Where the project's information went, newest first, and the blocks that apply to it. */
    getCodeProjectDataTrail: (projectId: Id, options?: RequestOptions) =>
      request('getCodeProjectDataTrail', { path: { projectId } }, options),
    updateCodeProjectBlocks: (projectId: Id, body: UpdateGovernanceBlocksRequest, options?: RequestOptions) =>
      request('updateCodeProjectBlocks', { path: { projectId }, body }, options),
    getCodeSessionRunsOn: (sessionId: Id, options?: RequestOptions) =>
      request('getCodeSessionRunsOn', { path: { sessionId } }, options),
    /** The folders the paired instances would run this session in (asked of them now). */
    getCodeSessionPeerFolders: (sessionId: Id, query: CodeSessionPeerFoldersQuery, options?: RequestOptions) =>
      request('getCodeSessionPeerFolders', { path: { sessionId }, query }, options),
    setCodeSessionRunsOn: (sessionId: Id, body: SetCodeSessionRunsOnRequest, options?: RequestOptions) =>
      request('setCodeSessionRunsOn', { path: { sessionId }, body }, options),
    getCodeProjectDeletion: (projectId: Id, options?: RequestOptions) =>
      request('getCodeProjectDeletion', { path: { projectId } }, options),
    deleteCodeProject: (projectId: Id, options?: RequestOptions) =>
      request('deleteCodeProject', { path: { projectId } }, options),
    getCodeSessionClaudeCode: (sessionId: Id, options?: RequestOptions) =>
      request('getCodeSessionClaudeCode', { path: { sessionId } }, options),
    getClaudeCodeContext: (projectId: Id, query: GetClaudeCodeContextQuery = {}, options?: RequestOptions) =>
      request('getClaudeCodeContext', { path: { projectId }, query }, options),
    syncClaudeCodeSessions: (projectId: Id, body: SyncClaudeCodeSessionsRequest, options?: RequestOptions) =>
      request('syncClaudeCodeSessions', { path: { projectId }, body }, options),
    /** The person's linked folders (the link resolver walks them). */
    listCodeFolderLinks: (options?: RequestOptions) => request('listCodeFolderLinks', {}, options),
    /** Links a folder of this machine to the project (a folder already linked moves). */
    putCodeFolderLink: (projectId: Id, body: PutCodeFolderLinkRequest, options?: RequestOptions) =>
      request('putCodeFolderLink', { path: { projectId }, body }, options),
    /** Names a Claude Code run's transcript, so it is read into a session of the project. */
    registerClaudeTranscript: (projectId: Id, body: RegisterClaudeTranscriptRequest, options?: RequestOptions) =>
      request('registerClaudeTranscript', { path: { projectId }, body }, options),
    /** The person's projectless chats (no project, no folder), newest first. */
    listProjectlessChats: (options?: RequestOptions) => request('listProjectlessChats', {}, options),
    /** Starts a projectless chat: an agent session with no project (never a Scratch project). */
    startProjectlessChat: (body: StartProjectlessChatRequest, options?: RequestOptions) =>
      request('startProjectlessChat', { body }, options),
    /** "Move into a project…": the chat's session, with its history, into a project (an existing or a new one). */
    moveProjectlessChat: (sessionId: Id, body: MoveProjectlessChatRequest, options?: RequestOptions) =>
      request('moveProjectlessChat', { path: { sessionId }, body }, options),
    /** The Pinned section: every open pinned session, across projects, the newest pin first. */
    listPinnedCodeSessions: (options?: RequestOptions) => request('listPinnedCodeSessions', {}, options),
    /** The AI calls one reply ran through; `messageId` is the reply's id or its reply id (`Message.replyId`). */
    getCodeMessageCalls: (sessionId: Id, messageId: Id, options?: RequestOptions) =>
      request('getCodeMessageCalls', { path: { sessionId, messageId } }, options),
    startCodeUltrareview: (sessionId: Id, body: StartCodeUltrareviewRequest, options?: RequestOptions) =>
      request('startCodeUltrareview', { path: { sessionId }, body }, options),
    getCodeUltrareview: (sessionId: Id, options?: RequestOptions) =>
      request('getCodeUltrareview', { path: { sessionId } }, options),
    getCodeSessionMessage: (sessionId: Id, messageId: Id, options?: RequestOptions) =>
      request('getCodeSessionMessage', { path: { sessionId, messageId } }, options),
    /** Rates a reply of the session (`value: null` clears the rating). */
    setCodeMessageFeedback: (sessionId: Id, messageId: Id, body: SetMessageFeedbackRequest, options?: RequestOptions) =>
      request('setCodeMessageFeedback', { path: { sessionId, messageId }, body }, options),
    /** The Code tab's chat strip: the person's open chats, running and waiting ones first. */
    listCodeChatStrip: (query: ListCodeChatStripQuery, options?: RequestOptions) =>
      request('listCodeChatStrip', { query }, options),
    /** Marks the session seen (its strip dot clears on every device). */
    markCodeSessionSeen: (sessionId: Id, options?: RequestOptions) =>
      request('markCodeSessionSeen', { path: { sessionId } }, options),
    getCodeSessionClaudeAccounts: (sessionId: Id, options?: RequestOptions) =>
      request('getCodeSessionClaudeAccounts', { path: { sessionId } }, options),
    /** The Claude Code conversations the chat has run in, and which its next turn continues. */
    listCodeSessionClaudeConversations: (sessionId: Id, options?: RequestOptions) =>
      request('listCodeSessionClaudeConversations', { path: { sessionId } }, options),
    /** Continue an earlier Claude Code conversation of the chat, at its end, from its next turn. */
    continueCodeSessionClaudeConversation: (
      sessionId: Id,
      body: ContinueCodeSessionClaudeConversationRequest,
      options?: RequestOptions,
    ) => request('continueCodeSessionClaudeConversation', { path: { sessionId }, body }, options),
    /** The API accounts the chat may pick per platform on its harness, and its picks. */
    getCodeSessionAccountPicks: (sessionId: Id, options?: RequestOptions) =>
      request('getCodeSessionAccountPicks', { path: { sessionId } }, options),
    listCodeShelf: (query: ListCodeShelfQuery, options?: RequestOptions) =>
      request('listCodeShelf', { query }, options),
    restoreCodeSession: (sessionId: Id, options?: RequestOptions) =>
      request('restoreCodeSession', { path: { sessionId } }, options),
    purgeCodeSession: (sessionId: Id, options?: RequestOptions) =>
      request('purgeCodeSession', { path: { sessionId } }, options),
    emptyCodeTrash: (options?: RequestOptions) => request('emptyCodeTrash', {}, options),
    clearCodeSession: (sessionId: Id, options?: RequestOptions) =>
      request('clearCodeSession', { path: { sessionId } }, options),
    listCodeSessionTimers: (sessionId: Id, options?: RequestOptions) =>
      request('listCodeSessionTimers', { path: { sessionId } }, options),
    cancelCodeSessionTimer: (sessionId: Id, timerId: Id, options?: RequestOptions) =>
      request('cancelCodeSessionTimer', { path: { sessionId, timerId } }, options),
    // @gen:client
  }),
});
