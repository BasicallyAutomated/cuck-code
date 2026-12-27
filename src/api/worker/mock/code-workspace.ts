/**
 * The mock coding workspace: what a coding backend with a server sandbox does, in memory. Each project is an
 * in-memory tool host (packages/tool-host/src/memory) seeded with the sample project; the REST endpoints are tool
 * calls on it; agent sessions run the mock agent (src/mocks/code/agent.ts) and stream its reply like chat;
 * terminals, test runs and the language-server proxy speak over the realtime connection.
 *
 * Security works as on a real server: the project host enforces confinement, protected paths and the deny list;
 * each session's PermissionGate (its mode and "allow for this session" rules) decides, and asks the user through a
 * `permission_request` part answered by `respondCodePermission`. In `ask` mode edits are proposed as pending
 * `file_edit` parts (`decideCodeEdit`, per hunk) and only accepted hunks are written. Client-hosted sessions send
 * `tool.request` events instead and wait for `submitCodeToolResult`.
 *
 * Environment-neutral (api.worker in the app; Node for the SDK's mock transport). Holds no data of its own.
 */
import type {
  ListCodeSessionClaudeConversationsResult,
  ChatHarnessId,
  RegisteredChatHarnessId,
  ActOnCodeSubagentRequest,
  ApiErrorCode,
  Attachment,
  CodeChatStripEntry,
  CodeChatStripStatus,
  CodeDiagnostic,
  CodeFile,
  CodeLspResult,
  CodeProject,
  CodeProjectDeleted,
  CodeProjectDeletion,
  CodeRealtimeAction,
  CodeSession,
  CodeShelf,
  ListCodeShelfResult,
  PurgeCodeSessionsResult,
  CodeSessionEngine,
  CodeUploadConflictChoice,
  CodeTerminal,
  CodeTestRun,
  CodeToolResult,
  CodeTreeListing,
  CreateCodeProjectRequest,
  DecideCodeEditRequest,
  FileEditPart,
  GitFileState,
  HunkDecision,
  Id,
  Message,
  MarkCodeSessionSeenResult,
  MessageFeedback,
  MessageSafety,
  MessagePart,
  MoveProjectlessChatRequest,
  PinnedCodeSession,
  PermissionDecision,
  PermissionRequestPart,
  RealtimeEvent,
  CodeStartingContext,
  RestoreCodeCheckpointResult,
  CodeRewindRestore,
  RewindCodeSessionResult,
  SwitchCodeMessageVersionResult,
  StartCodeSessionRequest,
  StartProjectlessChatRequest,
  StreamLifecycleEvent,
  StreamOutcome,
  SubagentList,
  SubagentNode,
  UpdateCodeProjectRequest,
  UpdateCodeSessionRequest,
  GetCodeSessionAccountPicksResult,
  GetCodeSessionClaudeAccountsResult,
} from '../../contract/index.ts';
import { accountPicksOf, openCodeEngineOf, withAccountPick, type MockAccountPicks } from './code-account-picks.ts';
import { CODE_CHATS_RESOURCE, CODE_TRASH_DAYS } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { OCTET_STREAM_MIME } from '../mime.ts';
import { mockCreateFolder, mockPlaceUpload } from './code-tree-adds.ts';
import {
  checkClaudePick,
  claudeAccountsOf,
  claudeEngineOf,
  harnessEngineOf,
  claudeOutFailure,
  claudeOutOf,
} from './code-claude-accounts.ts';
import { createMemoryToolHost, type MemoryToolHost } from '../../../../packages/tool-host/src/memory/index.ts';
import { CommandPolicy, DEFAULT_DENY_PATTERNS } from '../../../../packages/tool-host/src/policy/commands.ts';
import { PermissionGate } from '../../../../packages/tool-host/src/policy/gate.ts';
import { TerminalLogs } from '../../../../packages/tool-host/src/wire/terminal.ts';
import { attachOffset, terminalEvent } from '../code-terminal.ts';
import type { ToolErrorCode } from '../../../../packages/tool-host/src/protocol/errors.ts';
import type {
  CallEvent,
  ToolCall,
  ToolInput,
  ToolName,
  ToolResult,
} from '../../../../packages/tool-host/src/protocol/tools.ts';
import { formatVersion, TOOL_PROTOCOL_VERSION } from '../../../../packages/tool-host/src/protocol/version.ts';
import { runAgentTurn, type AgentToolOptions, type AgentTurnIo } from '../../../mocks/code/agent.ts';
import { MockCrew } from '../../../mocks/code/crew.ts';
import { SAMPLE_FILES, SAMPLE_TEST_COMMAND, SAMPLE_TEST_RULES } from '../../../mocks/code/sample-project.ts';
import {
  CODE_AUTHOR_IDS,
  CODE_GIT_AUTHOR,
  CODE_INITIAL_COMMIT,
  CODE_SANDBOX_ROOT,
  CODE_TIMING,
  claudeRanOutText,
  codeErrors,
  MOCK_CLAUDE_CONVERSATIONS,
  languageOf,
  NEW_PROJECT_DEFAULTS,
  NEW_SESSION_TITLE,
  OTHER_PEOPLES_PROJECTS,
  SAMPLE_DEFINITION_PREFIX,
  SAMPLE_DIAGNOSTIC_RULES,
  SAMPLE_PROJECT,
  SAMPLE_SESSION,
  SAMPLE_SESSION_MESSAGES,
  SAMPLE_STARTING_CONTEXT,
  SAMPLE_SYMBOL_DOCS,
  CHATS_CONTAINER,
} from '../../../mocks/code.mock.ts';
import { MOCK_TIMING } from '../../../mocks/timing.ts';
import type { StreamPlan } from '../mock-scenario.ts';
import type { DeltaSink } from '../backend.ts';
import { linkSignals, sleep } from '../delay.ts';
import { ReplyTextDocs } from '../reply-text-docs.ts';
import { longSession, runningListed, streamRunning, type RunningFixture } from './code-long-sessions.ts';

/** Tool errors as API errors (a refused path is `forbidden`, a stale etag `conflict`, …). */
export const TOOL_TO_API: Readonly<Record<ToolErrorCode, ApiErrorCode>> = {
  invalid_input: 'validation',
  unknown_tool: 'validation',
  unsupported: 'validation',
  not_found: 'not_found',
  already_exists: 'conflict',
  not_a_directory: 'validation',
  is_a_directory: 'validation',
  outside_root: 'forbidden',
  protected_path: 'forbidden',
  permission_denied: 'forbidden',
  command_denied: 'forbidden',
  conflict: 'conflict',
  edit_no_match: 'validation',
  edit_ambiguous: 'validation',
  patch_failed: 'validation',
  binary_file: 'validation',
  too_large: 'validation',
  timeout: 'timeout',
  cancelled: 'cancelled',
  git_error: 'validation',
  not_a_repository: 'validation',
  io_error: 'server',
  protocol_error: 'validation',
  internal: 'server',
};

/** Tools that change files (an ungranted one obeys the session's mode). */
const EDIT_TOOLS: ReadonlySet<ToolName> = new Set<ToolName>(['fs.write', 'fs.edit', 'fs.move', 'fs.delete']);
/** Tools whose input names the one file they wrote (a `code.files.changed` and fresh diagnostics follow). */
const WRITE_TOOLS: ReadonlySet<ToolName> = new Set<ToolName>(['fs.write', 'fs.edit']);
/** Tools that change the checked-out branch. */
const BRANCH_TOOLS: ReadonlySet<ToolName> = new Set<ToolName>(['git.branch.create', 'git.branch.switch']);

export interface CodeWorkspaceDeps {
  readonly now: () => number;
  readonly newId: () => string;
  readonly latency: (ms: number) => number;
  /** Realtime pushes (dropped while the connection is not open). */
  readonly push: (event: RealtimeEvent) => void;
  readonly lifetime: AbortSignal;
  /** A finished upload by id (`SendCodeMessageRequest.attachmentIds`); absent: none is found. */
  readonly attachment?: (id: Id) => Attachment | undefined;
  /**
   * The document a projectless chat's reply writes for these words (the Chat tab's canvas on sessions: a draft asked
   * for, or the document in context, `documentId`, made shorter: ./canvas.ts), written when its part plays; null:
   * none. Absent: replies write none.
   */
  readonly canvasPart?: (content: string, sessionId: Id, documentId?: Id) => Promise<MessagePart | null>;
  /**
   * The output classifier's verdict on a projectless chat's reply to these words (the Chat tab's flagged replies,
   * `moderation.outputSafety`); null: not flagged. Absent: replies are never flagged.
   */
  readonly safetyOf?: (content: string) => MessageSafety | null;
  /**
   * The Chat tab's old assistant conversations the import brought into sessions (`node server/scripts/chat-import.ts
   * --apply`): each is a projectless chat under its own session id, its turns the conversation's, made when first
   * opened. Absent: none.
   */
  readonly importedChats?: () => readonly ImportedChat[];
}

/** A conversation the import brought into a session (see `CodeWorkspaceDeps.importedChats`). */
export interface ImportedChat {
  readonly sessionId: Id;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly messageCount: number;
  readonly pinned: boolean;
  /** The turns on show, oldest first, and the words that have other versions (generated on first use). */
  readonly made: () => { readonly turns: readonly Message[]; readonly versions: readonly ImportedVersions[] };
}

/**
 * The versions of a turn's words (`Message.versions`): the ids of the words of each (`<turn>:in`, oldest first, the
 * one on show last), and each version's turn: its words and reply. `at` is where the words stand in the turns.
 */
export interface ImportedVersions {
  readonly at: number;
  readonly ids: readonly Id[];
  readonly tails: readonly (readonly Message[])[];
}

interface ProjectState {
  project: CodeProject;
  readonly host: MemoryToolHost;
  readonly terminals: Map<Id, CodeTerminal>;
  /** Terminal output with offsets (A1.12): live `code.terminal.output`, and the replay a `code.terminal.attach` asks. */
  readonly logs: TerminalLogs;
  readonly runs: Map<Id, { run: CodeTestRun; readonly controller: AbortController }>;
  /** Language-server documents: what the editor has open (text not saved yet). */
  readonly documents: Map<string, string>;
  readonly seq: Map<Id, number>;
}

interface Waiter<T> {
  readonly resolve: (value: T) => void;
}

interface SessionState {
  session: CodeSession;
  readonly messages: Message[];
  readonly gate: PermissionGate;
  readonly permissions: Map<
    Id,
    Waiter<PermissionDecision> & { part: PermissionRequestPart; readonly locate: PartLocation }
  >;
  readonly edits: Map<Id, Waiter<FileEditPart> & { part: FileEditPart; readonly locate: PartLocation }>;
  readonly tools: Map<Id, Waiter<ToolResult>>;
  readonly checkpoints: Map<Id, PartLocation>;
  streaming: boolean;
  /** Its latest turn's crew (A2.7), kept after the turn so the bar still shows how each ended. */
  crew: MockCrew | null;
  /** The reply streaming now (its id), and the messages sent while it runs, waiting for its next part. */
  replyId: Id | null;
  readonly steers: { readonly id: Id; readonly text: string; readonly sentAt: string }[];
  /** When its newest reply ended (the chat strip's recency and news), and when the person last opened it. */
  activityAt: string | null;
  seenAt: string | null;
  /** Switched to Claude Code here (`setCodeSessionRunsOn { claudeCode }`): its replies run as its Claude account. */
  claudeCode: boolean;
  /** Converted to a registered harness here (`setCodeSessionRunsOn { harness }`: OpenCode); null: none. */
  harness: RegisteredChatHarnessId | null;
  /** Its API account per platform, per harness (`updateCodeSession { accountPick }`: ./code-account-picks.ts). */
  accountPicks: MockAccountPicks;
  /** One of the big sessions' reply that was running when it was made (./code-long-sessions.ts); null: none. */
  fixture: RunningFixture | null;
}

/** Where a part lives: a message and its index (to update it after the stream). */
interface PartLocation {
  readonly messageId: Id;
  readonly index: number;
  readonly update: (part: MessagePart) => void;
}

export interface CodeStreamContext {
  readonly signal: AbortSignal;
  readonly onEvent: (event: StreamLifecycleEvent) => void;
  readonly plan: StreamPlan;
  /** Why the stream was aborted: a user stop (`cancel`), or a refused cancel. */
  readonly stop: () =>
    { readonly kind: 'cancel' } | { readonly kind: 'refuse'; readonly error: ApiFailure['body'] } | undefined;
}

/** `tool` stays a literal union (a protocol constant), never free text. */
function call<T extends ToolName>(
  host: MemoryToolHost,
  id: string,
  tool: T,
  input: ToolInput<T>,
  context: {
    readonly signal?: AbortSignal;
    readonly onEvent?: (event: CallEvent) => void;
    readonly grant?: boolean;
  } = {},
): Promise<ToolResult<T>> {
  return host.call({ id, tool, input }, context);
}

function unwrap<T extends ToolName>(result: ToolResult<T>): ToolResult<T> & { readonly ok: true } {
  if (result.ok) return result;
  throw new ApiFailure(codeErrors.tool(TOOL_TO_API[result.error.code], result.error.message).error);
}

function waitFor<T>(signal: AbortSignal, register: (resolve: (value: T) => void) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(
        new ApiFailure(codeErrors.tool('cancelled', signal.reason instanceof Error ? signal.reason.message : '').error),
      );
      return;
    }
    const onAbort = () => {
      reject(new ApiFailure(codeErrors.tool('cancelled', '').error));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    register((value) => {
      signal.removeEventListener('abort', onAbort);
      resolve(value);
    });
  });
}

/** A session answering or waiting on someone: its project cannot be deleted under it. */
const isBusy = (state: SessionState): boolean => state.streaming || state.session.status !== 'idle';

/** The person's hidden chats container (projectless chats): held like a project, never listed as one. */
export const MOCK_CHATS_PROJECT_ID = CHATS_CONTAINER.id;

export class CodeWorkspace {
  readonly #deps: CodeWorkspaceDeps;
  readonly #projects = new Map<Id, ProjectState>();
  readonly #sessions = new Map<Id, SessionState>();
  /** Sessions in the Trash (`deleteCodeSession`), hidden from every other read, with when they went there. */
  readonly #trash = new Map<Id, { readonly state: SessionState; readonly deletedAt: string }>();
  /**
   * Everyone else's projects (an admin's `scope=all`): never in the person's own list; held like any project once
   * opened by id (an admin reaches every project, 2026-12-04), gone once deleted.
   */
  readonly #others = new Map<Id, CodeProject>(OTHER_PEOPLES_PROJECTS.map((project) => [project.id, project]));

  constructor(deps: CodeWorkspaceDeps) {
    this.#deps = deps;
    this.#addProject(SAMPLE_PROJECT, true);
    const sample = this.#newSession(SAMPLE_SESSION, SAMPLE_PROJECT);
    sample.messages.push(...SAMPLE_SESSION_MESSAGES);
  }

  #iso(): string {
    return new Date(this.#deps.now()).toISOString();
  }

  #addProject(project: CodeProject, seeded: boolean): ProjectState {
    const host = createMemoryToolHost({
      files: seeded ? SAMPLE_FILES : {},
      root: CODE_SANDBOX_ROOT,
      git: { author: CODE_GIT_AUTHOR, initialCommit: seeded ? CODE_INITIAL_COMMIT : null },
      tests: { command: project.settings.testCommand ?? SAMPLE_TEST_COMMAND, rules: SAMPLE_TEST_RULES },
      // The sandbox's own gate lets everything through that policy allows; each session's gate asks the user.
      permissions: { mode: 'bypass', allowBypass: true, commands: this.#commandsOf(project) },
      protectedPaths: project.settings.protectedPaths,
      now: this.#deps.now,
      newId: this.#deps.newId,
    });
    const state: ProjectState = {
      project,
      host,
      terminals: new Map(),
      logs: new TerminalLogs(host),
      runs: new Map(),
      documents: new Map(),
      seq: new Map(),
    };
    host.subscribe((event) => {
      const terminal = state.terminals.get(event.ptyId);
      if (event.kind !== 'pty.output') {
        if (terminal) state.terminals.set(event.ptyId, { ...terminal, status: 'exited', exitCode: event.exitCode });
        this.#deps.push({ type: 'code.exit', streamId: event.ptyId, exitCode: event.exitCode });
      }
    });
    this.#projects.set(project.id, state);
    return state;
  }

  #commandsOf(project: CodeProject): CommandPolicy {
    return new CommandPolicy({
      allow: project.settings.allowCommands,
      deny: [...DEFAULT_DENY_PATTERNS, ...project.settings.denyCommands],
    });
  }

  #project(projectId: Id): ProjectState {
    const other = this.#others.get(projectId);
    const state = this.#projects.get(projectId) ?? (other === undefined ? undefined : this.#addProject(other, false));
    if (!state) throw new ApiFailure(codeErrors.projectNotFound.error);
    return state;
  }

  #session(sessionId: Id): SessionState {
    const state = this.#sessions.get(sessionId) ?? this.#longSession(sessionId) ?? this.#importedChat(sessionId);
    if (!state) throw new ApiFailure(codeErrors.sessionNotFound.error);
    return state;
  }

  /** Imported chats opened once (held in `#sessions` since; one gone from there is trashed or purged, never listed again). */
  readonly #opened = new Set<Id>();

  /** The other versions of an imported chat's words, by session (see `ImportedVersions`). */
  readonly #versions = new Map<Id, ImportedVersions[]>();

  /**
   * Dev/e2e (`preloadMessages`): the imported chat's conversation got a new thread, so its session, if opened, is
   * forgotten; the next read makes it again from that thread.
   */
  forgetImportedChat(sessionId: Id): void {
    if (!this.#opened.delete(sessionId)) return;
    this.#sessions.delete(sessionId);
    this.#versions.delete(sessionId);
  }

  /** The projectless session of an imported conversation, made the first time it is asked for; else undefined. */
  #importedChat(sessionId: Id): SessionState | undefined {
    const chat = this.#deps.importedChats?.().find((one) => one.sessionId === sessionId);
    if (chat === undefined || this.#opened.has(sessionId)) return undefined;
    this.#opened.add(sessionId);
    const state = this.#newSession(this.#importedSession(chat), this.#chatsProject());
    const { turns, versions } = chat.made();
    state.messages.push(...turns);
    if (versions.length > 0) this.#versions.set(sessionId, [...versions]);
    return state;
  }

  #importedSession(chat: ImportedChat): CodeSession {
    return {
      id: chat.sessionId,
      projectId: MOCK_CHATS_PROJECT_ID,
      title: chat.title,
      permissionMode: 'ask',
      toolHost: 'server',
      toolsets: [],
      status: 'idle',
      rules: { edits: false, commands: [], tools: [] },
      messageCount: chat.messageCount,
      createdAt: chat.createdAt,
      updatedAt: chat.updatedAt,
      projectless: true,
      assistantId: null,
      knowledgeBaseIds: [],
      useMemory: true,
      temporary: false,
      modelId: null,
      // How its commands run and the machines turned off (server/features/sessions/limits.ts), as every chat's read has.
      commands: null,
      machinesOff: [],
      ...(chat.pinned ? { pinnedAt: chat.updatedAt } : {}),
    };
  }

  /** One of the big sessions (./code-long-sessions.ts), made the first time its id is asked for; else undefined. */
  #longSession(sessionId: Id): SessionState | undefined {
    const projectless = sessionId.startsWith(CHATS_CONTAINER.chatIdPrefix);
    const project = projectless ? this.#chatsProject() : SAMPLE_PROJECT;
    const made = longSession(sessionId, project.id, projectless, this.#iso());
    if (made === null) return undefined;
    const state = this.#newSession(made.session, project);
    state.messages.push(...made.messages);
    state.fixture = made.running;
    return state;
  }

  #output(state: ProjectState, streamId: Id, stream: 'stdout' | 'stderr' | 'pty', data: string): void {
    const seq = (state.seq.get(streamId) ?? 0) + 1;
    state.seq.set(streamId, seq);
    this.#deps.push({ type: 'code.output', streamId, seq, stream, data });
  }

  #changed(state: ProjectState, paths: readonly string[]): void {
    this.#deps.push({ type: 'code.files.changed', projectId: state.project.id, paths });
  }

  // ── projects ──────────────────────────────────────────────────────────────────────────────────────

  projects(): readonly CodeProject[] {
    return [...this.#projects.values()]
      .map((state) => state.project)
      .filter((project) => project.id !== MOCK_CHATS_PROJECT_ID && !this.#others.has(project.id));
  }

  /** Every project of everyone (an admin's `scope=all`): the person's own, then everyone else's as they are now. */
  everyonesProjects(): readonly CodeProject[] {
    return [
      ...this.projects(),
      ...[...this.#others.values()].map((project) => this.#projects.get(project.id)?.project ?? project),
    ];
  }

  createProject(request: CreateCodeProjectRequest): CodeProject {
    const now = this.#iso();
    const project: CodeProject = {
      id: this.#deps.newId(),
      scope: request.scope ?? 'org',
      name: request.name,
      description: NEW_PROJECT_DEFAULTS.description,
      permissionMode: request.permissionMode ?? SAMPLE_PROJECT.permissionMode,
      settings: { ...NEW_PROJECT_DEFAULTS.settings, ...request.settings },
      branch: NEW_PROJECT_DEFAULTS.branch,
      createdAt: now,
      updatedAt: now,
      lastOpenedAt: null,
    };
    // The mock has no network: a git source is served as the sample project.
    this.#addProject(project, request.source.kind !== 'empty');
    return project;
  }

  /** Throws `not_found` for a project the workspace does not hold (no side effects, unlike openProject). */
  requireProject(projectId: Id): void {
    this.#project(projectId);
  }

  /** Throws `not_found` for a session the workspace does not hold. */
  requireSession(sessionId: Id): void {
    this.#session(sessionId);
  }

  /** The project as it is now (no side effects). */
  peekProject(projectId: Id): CodeProject {
    return this.#project(projectId).project;
  }

  openProject(projectId: Id): CodeProject {
    const state = this.#project(projectId);
    state.project = { ...state.project, lastOpenedAt: this.#iso() };
    return state.project;
  }

  updateProject(projectId: Id, patch: UpdateCodeProjectRequest): CodeProject {
    const state = this.#project(projectId);
    state.project = {
      ...state.project,
      ...(patch.name === undefined ? {} : { name: patch.name }),
      ...(patch.permissionMode === undefined ? {} : { permissionMode: patch.permissionMode }),
      settings: { ...state.project.settings, ...patch.settings },
      updatedAt: this.#iso(),
    };
    return state.project;
  }

  /** What deleting the project would do (the mock's projects all live in its sandbox: the files always go). */
  deletionOf(projectId: Id): CodeProjectDeletion {
    const { project } = this.#project(projectId);
    const sessions = this.#sessionsOf(projectId);
    return {
      projectId,
      name: project.name,
      canDelete: true,
      folder: `${CODE_SANDBOX_ROOT}/${project.name}`,
      files: 'removed',
      sessions: sessions.length,
      // The mock has one person: every running session is the caller's own.
      running: { titles: sessions.filter(isBusy).map((state) => state.session.title), others: 0 },
      linkedToHub: false,
    };
  }

  /** Deletes the project with its sessions and terminals; refused (`conflict`) while one of its sessions runs. */
  deleteProject(projectId: Id): CodeProjectDeleted {
    const state = this.#project(projectId);
    const sessions = this.#sessionsOf(projectId);
    if (sessions.some(isBusy)) throw new ApiFailure(codeErrors.projectRunning.error);
    for (const session of sessions) this.#sessions.delete(session.session.id);
    for (const terminalId of state.terminals.keys()) {
      this.#deps.push({ type: 'code.exit', streamId: terminalId, exitCode: null });
    }
    this.#projects.delete(projectId);
    this.#others.delete(projectId);
    return { projectId, sessions: sessions.length, files: 'removed', hub: null, removed: {} };
  }

  #sessionsOf(projectId: Id): readonly SessionState[] {
    return [...this.#sessions.values()].filter((state) => state.session.projectId === projectId);
  }

  // ── files ─────────────────────────────────────────────────────────────────────────────────────────

  async #gitStates(state: ProjectState): Promise<Map<string, GitFileState>> {
    const status = await call(state.host, this.#deps.newId(), 'git.status', {});
    const states = new Map<string, GitFileState>();
    if (!status.ok) return states;
    for (const file of status.output.files) {
      const fileState = file.worktree === 'unmodified' ? file.index : file.worktree;
      states.set(file.path, fileState);
      // A directory shows that something inside changed.
      for (let slash = file.path.indexOf('/'); slash > 0; slash = file.path.indexOf('/', slash + 1)) {
        states.set(file.path.slice(0, slash), 'modified');
      }
    }
    return states;
  }

  async tree(projectId: Id, path: string | undefined): Promise<CodeTreeListing> {
    const state = this.#project(projectId);
    const listing = unwrap(await call(state.host, this.#deps.newId(), 'fs.list', path === undefined ? {} : { path }));
    const states = await this.#gitStates(state);
    return {
      path: listing.output.path,
      entries: listing.output.entries.flatMap((entry) =>
        entry.kind === 'other'
          ? []
          : [
              {
                name: entry.name,
                path: entry.path,
                kind: entry.kind,
                size: entry.size,
                git: states.get(entry.path) ?? null,
                outsideRoot: entry.outsideRoot ?? false,
              },
            ],
      ),
      truncated: listing.output.truncated,
    };
  }

  /** A file's bytes as a Blob (the host's base64 read; the mock host's own read limit applies). */
  async readBytes(projectId: Id, path: string): Promise<Blob> {
    const state = this.#project(projectId);
    const { output } = unwrap(await call(state.host, this.#deps.newId(), 'fs.read', { path, encoding: 'base64' }));
    const raw = atob(output.content);
    const bytes = new Uint8Array(raw.length);
    for (let at = 0; at < raw.length; at += 1) bytes[at] = raw.charCodeAt(at);
    return new Blob([bytes], { type: OCTET_STREAM_MIME });
  }

  async readFile(projectId: Id, path: string, startLine?: number, endLine?: number): Promise<CodeFile> {
    const state = this.#project(projectId);
    const range =
      startLine === undefined && endLine === undefined
        ? {}
        : {
            offset: startLine ?? 1,
            ...(endLine === undefined ? {} : { limit: Math.max(1, endLine - (startLine ?? 1) + 1) }),
          };
    const read = await call(state.host, this.#deps.newId(), 'fs.read', { path, ...range });
    if (!read.ok && read.error.code === 'binary_file') {
      const stat = unwrap(await call(state.host, this.#deps.newId(), 'fs.stat', { path }));
      return {
        path: stat.output.path,
        content: '',
        etag: stat.output.etag ?? '',
        size: stat.output.size,
        binary: true,
        encoding: null,
        lineEnding: null,
        totalLines: 0,
        startLine: 0,
        endLine: 0,
        truncated: false,
        language: null,
      };
    }
    const { output } = unwrap(read);
    return {
      path: output.path,
      content: output.content,
      etag: output.etag,
      size: output.size,
      binary: output.binary,
      encoding: output.encoding,
      lineEnding: output.lineEnding,
      totalLines: output.totalLines,
      startLine: output.startLine,
      endLine: output.endLine,
      truncated: output.truncated,
      language: languageOf(output.path),
    };
  }

  async writeFile(projectId: Id, path: string, content: string, baseEtag: string | null) {
    const state = this.#project(projectId);
    const written = unwrap(await call(state.host, this.#deps.newId(), 'fs.write', { path, content, baseEtag }));
    this.#changed(state, [written.output.path]);
    this.#diagnose(state, written.output.path, content);
    return written.output;
  }

  /** A new folder from the file tree (./code-tree-adds.ts has the rules). */
  async createFolder(projectId: Id, path: string): Promise<{ readonly path: string }> {
    const state = this.#project(projectId);
    const created = await mockCreateFolder(state.host, state.project.settings.protectedPaths, path);
    this.#changed(state, [created.path]);
    return created;
  }

  /** An uploaded file's bytes put into the project at `path` (./code-tree-adds.ts has the rules). */
  async placeUpload(projectId: Id, path: string, bytes: Uint8Array, choice: CodeUploadConflictChoice) {
    const state = this.#project(projectId);
    const placed = await mockPlaceUpload(state.host, state.project.settings.protectedPaths, path, bytes, choice);
    if (placed.outcome !== 'skipped') this.#changed(state, [placed.path]);
    return placed;
  }

  /** "Go to file": every file (`fs.glob`), filtered by the characters of `q` in order, case-insensitively. */
  async files(projectId: Id, q = '', limit = 200) {
    const state = this.#project(projectId);
    const found = unwrap(await call(state.host, this.#deps.newId(), 'fs.glob', { pattern: '**/*' }));
    const wanted = q.toLowerCase();
    const matches = found.output.paths.filter((path) => {
      let at = 0;
      for (const char of path.toLowerCase()) if (char === wanted[at]) at += 1;
      return at === wanted.length;
    });
    const cap = Math.min(Math.max(1, limit), 1000);
    return { paths: matches.slice(0, cap), truncated: found.output.truncated || matches.length > cap };
  }

  async search(projectId: Id, q: string, regex: boolean, caseSensitive: boolean, include?: string, limit?: number) {
    const state = this.#project(projectId);
    const found = unwrap(
      await call(state.host, this.#deps.newId(), 'fs.grep', {
        pattern: q,
        literal: !regex,
        ignoreCase: !caseSensitive,
        ...(include === undefined ? {} : { glob: include }),
        ...(limit === undefined ? {} : { limit }),
      }),
    );
    return {
      matches: found.output.matches.map((match) => ({
        path: match.path,
        line: match.line,
        column: match.column,
        text: match.text,
      })),
      filesSearched: found.output.filesSearched,
      truncated: found.output.truncated,
    };
  }

  // ── git ───────────────────────────────────────────────────────────────────────────────────────────

  async git<
    T extends
      | 'git.status'
      | 'git.diff'
      | 'git.commit'
      | 'git.branch.list'
      | 'git.branch.create'
      | 'git.branch.switch'
      | 'git.log',
  >(projectId: Id, tool: T, input: ToolInput<T>) {
    const state = this.#project(projectId);
    const result = unwrap(await call(state.host, this.#deps.newId(), tool, input));
    if (BRANCH_TOOLS.has(tool)) {
      const status = await call(state.host, this.#deps.newId(), 'git.status', {});
      if (status.ok) state.project = { ...state.project, branch: status.output.branch };
      this.#changed(state, []);
    }
    return result.output;
  }

  // ── terminals ─────────────────────────────────────────────────────────────────────────────────────

  async openTerminal(projectId: Id, cols: number, rows: number, cwd?: string): Promise<CodeTerminal> {
    const state = this.#project(projectId);
    const opened = unwrap(
      await call(state.host, this.#deps.newId(), 'pty.open', { cols, rows, ...(cwd === undefined ? {} : { cwd }) }),
    );
    const terminal: CodeTerminal = {
      id: opened.output.ptyId,
      projectId,
      shell: opened.output.shell,
      cols,
      rows,
      status: 'open',
      exitCode: null,
      createdAt: this.#iso(),
    };
    state.terminals.set(terminal.id, terminal);
    state.logs.track(terminal.id);
    state.logs.attach(terminal.id, null, (frame) => {
      this.#deps.push(terminalEvent(frame));
    });
    return terminal;
  }

  async closeTerminal(projectId: Id, terminalId: Id): Promise<CodeTerminal> {
    const state = this.#project(projectId);
    const terminal = state.terminals.get(terminalId);
    if (!terminal) throw new ApiFailure(codeErrors.terminalNotFound.error);
    if (terminal.status === 'exited') return terminal;
    const closed = await call(state.host, this.#deps.newId(), 'pty.close', { ptyId: terminalId });
    const done: CodeTerminal = { ...terminal, status: 'exited', exitCode: closed.ok ? closed.output.exitCode : null };
    state.terminals.set(terminalId, done);
    return done;
  }

  // ── tests ─────────────────────────────────────────────────────────────────────────────────────────

  startTests(projectId: Id, filter?: string): CodeTestRun {
    const state = this.#project(projectId);
    const run: CodeTestRun = {
      id: this.#deps.newId(),
      projectId,
      command: state.project.settings.testCommand ?? SAMPLE_TEST_COMMAND,
      status: 'running',
      summary: { total: 0, passed: 0, failed: 0, skipped: 0, durationMs: 0 },
      suites: [],
      startedAt: this.#iso(),
      finishedAt: null,
    };
    const controller = new AbortController();
    const entry = { run, controller };
    state.runs.set(run.id, entry);
    void (async () => {
      try {
        const { signal, unlink } = linkSignals(controller.signal, this.#deps.lifetime);
        try {
          await sleep(this.#deps.latency(CODE_TIMING.testRunMs), signal);
        } finally {
          unlink();
        }
      } catch {
        // Cancelled before it started: the cancel already set the state.
        return;
      }
      const result = await call(state.host, this.#deps.newId(), 'test.run', filter === undefined ? {} : { filter }, {
        signal: controller.signal,
        grant: true,
        onEvent: (event) => {
          if (event.kind === 'output') this.#output(state, run.id, event.stream, event.data);
          else this.#deps.push({ type: 'code.test', runId: run.id, testCase: event.case });
        },
      });
      if (entry.run.status !== 'running') return;
      entry.run = result.ok
        ? {
            ...run,
            status: result.output.status,
            summary: result.output.summary,
            suites: result.output.suites,
            finishedAt: this.#iso(),
          }
        : { ...run, status: 'error', finishedAt: this.#iso() };
      this.#deps.push({ type: 'code.exit', streamId: run.id, exitCode: result.ok ? result.output.exitCode : null });
    })();
    return run;
  }

  testRun(projectId: Id, runId: Id): CodeTestRun {
    const entry = this.#project(projectId).runs.get(runId);
    if (!entry) throw new ApiFailure(codeErrors.testRunNotFound.error);
    return entry.run;
  }

  cancelTests(projectId: Id, runId: Id): CodeTestRun {
    const entry = this.#project(projectId).runs.get(runId);
    if (!entry) throw new ApiFailure(codeErrors.testRunNotFound.error);
    if (entry.run.status === 'running') {
      entry.run = { ...entry.run, status: 'cancelled', finishedAt: this.#iso() };
      entry.controller.abort();
    }
    return entry.run;
  }

  // ── language intelligence ─────────────────────────────────────────────────────────────────────────

  #diagnosticsFor(path: string, text: string): CodeDiagnostic[] {
    return SAMPLE_DIAGNOSTIC_RULES.filter((rule) => rule.path === path && text.includes(rule.whenIncludes)).map(
      ({ whenIncludes: _when, ...diagnostic }) => diagnostic,
    );
  }

  #diagnose(state: ProjectState, path: string, text: string): void {
    this.#deps.push({
      type: 'code.diagnostics',
      projectId: state.project.id,
      path,
      diagnostics: this.#diagnosticsFor(path, text),
    });
  }

  diagnostics(projectId: Id, path?: string): CodeDiagnostic[] {
    const state = this.#project(projectId);
    const files = state.host.fs.files();
    const decoder = new TextDecoder();
    return [...files]
      .filter(([file]) => path === undefined || file === path)
      .flatMap(([file, bytes]) => this.#diagnosticsFor(file, state.documents.get(file) ?? decoder.decode(bytes)));
  }

  #lsp(
    state: ProjectState,
    method: 'hover' | 'completion' | 'definition',
    path: string,
    line: number,
    character: number,
  ): CodeLspResult | null {
    const text = state.documents.get(path) ?? state.host.fs.text(path) ?? '';
    const lineText = text.split('\n')[line] ?? '';
    let start = character;
    let end = character;
    while (start > 0 && /\w/.test(lineText.charAt(start - 1))) start -= 1;
    while (end < lineText.length && /\w/.test(lineText.charAt(end))) end += 1;
    const word = lineText.slice(start, end);
    if (method === 'completion') {
      const prefix = lineText.slice(start, character);
      return {
        kind: 'completion',
        items: Object.keys(SAMPLE_SYMBOL_DOCS)
          .filter((name) => name.startsWith(prefix))
          .map((label) => ({ label, kind: 'function', detail: null, insertText: null })),
        isIncomplete: false,
      };
    }
    const docs = SAMPLE_SYMBOL_DOCS[word];
    if (method === 'hover') {
      return docs === undefined
        ? null
        : {
            kind: 'hover',
            contents: docs,
            range: { start: { line, character: start }, end: { line, character: end } },
          };
    }
    const locations = [...state.host.fs.files().keys()].flatMap((file) => {
      const lines = (state.host.fs.text(file) ?? '').split('\n');
      const at = lines.findIndex((candidate) => candidate.startsWith(SAMPLE_DEFINITION_PREFIX(word)));
      if (word === '' || at < 0) return [];
      const column = (lines[at] ?? '').indexOf(word);
      return [
        {
          path: file,
          range: { start: { line: at, character: column }, end: { line: at, character: column + word.length } },
        },
      ];
    });
    return { kind: 'definition', locations };
  }

  /** Realtime actions from the client (terminal input, language-server traffic). Best effort, like typing. */
  action(action: CodeRealtimeAction): void {
    const state = this.#projects.get(action.projectId);
    if (!state) return;
    switch (action.type) {
      case 'code.terminal.input':
        void call(state.host, this.#deps.newId(), 'pty.input', { ptyId: action.terminalId, data: action.data });
        return;
      case 'code.terminal.attach': {
        const from = attachOffset(action.fromOffset);
        if (from === undefined) return;
        const head = state.logs.head(action.terminalId);
        state.logs.attach(action.terminalId, from ?? head ?? 0, (frame) => {
          this.#deps.push(terminalEvent(frame));
        })();
        return;
      }
      case 'code.terminal.resize':
        void call(state.host, this.#deps.newId(), 'pty.resize', {
          ptyId: action.terminalId,
          cols: action.cols,
          rows: action.rows,
        });
        return;
      case 'code.lsp.open':
      case 'code.lsp.change':
        state.documents.set(action.path, action.text);
        this.#diagnose(state, action.path, action.text);
        return;
      case 'code.lsp.close':
        state.documents.delete(action.path);
        return;
      case 'code.lsp.request':
        this.#deps.push({
          type: 'code.lsp.response',
          requestId: action.requestId,
          result: this.#lsp(state, action.method, action.path, action.position.line, action.position.character),
          error: null,
        });
        return;
    }
  }

  // ── sessions ──────────────────────────────────────────────────────────────────────────────────────

  #newSession(session: CodeSession, project: CodeProject): SessionState {
    const state: SessionState = {
      session,
      messages: [],
      gate: new PermissionGate({
        mode: session.permissionMode === 'bypass' ? 'ask' : session.permissionMode,
        commands: this.#commandsOf(project),
      }),
      permissions: new Map(),
      edits: new Map(),
      tools: new Map(),
      checkpoints: new Map(),
      streaming: false,
      crew: null,
      replyId: null,
      steers: [],
      activityAt: null,
      seenAt: null,
      claudeCode: false,
      harness: null,
      accountPicks: {},
      fixture: null,
    };
    this.#sessions.set(session.id, state);
    return state;
  }

  sessions(projectId: Id): readonly CodeSession[] {
    this.#project(projectId);
    return [...this.#sessions.values()]
      .map((state) => state.session)
      .filter((session) => session.projectId === projectId);
  }

  startSession(projectId: Id, request: StartCodeSessionRequest): CodeSession {
    const project = this.#project(projectId).project;
    const mode = request.permissionMode ?? project.permissionMode;
    // Bypass is the user's call on their own machine, never on the shared sandbox.
    if (mode === 'bypass' && request.toolHost === 'server') throw new ApiFailure(codeErrors.bypassRefused.error);
    const now = this.#iso();
    const session: CodeSession = {
      id: this.#deps.newId(),
      projectId,
      title: request.title ?? NEW_SESSION_TITLE,
      permissionMode: mode,
      toolHost: request.toolHost,
      toolsets: request.toolsets ?? ['files', 'commands', 'git', 'tests'],
      status: 'idle',
      rules: { edits: false, commands: [], tools: [] },
      messageCount: 0,
      modelId: null,
      effort: null,
      createdAt: now,
      updatedAt: now,
    };
    this.#newSession(session, project);
    return session;
  }

  session(sessionId: Id): CodeSession {
    return this.#session(sessionId).session;
  }

  // ── projectless chats ─────────────────────────────────────────────────────────────────────────────

  #chatsProject(): CodeProject {
    const held = this.#projects.get(MOCK_CHATS_PROJECT_ID);
    if (held) return held.project;
    const now = this.#iso();
    const project: CodeProject = {
      ...SAMPLE_PROJECT,
      id: MOCK_CHATS_PROJECT_ID,
      scope: 'personal',
      name: CHATS_CONTAINER.name,
      description: '',
      branch: null,
      createdAt: now,
      updatedAt: now,
      lastOpenedAt: null,
    };
    return this.#addProject(project, false).project;
  }

  /** `startProjectlessChat`: a session with no project (no toolsets, `projectless`). */
  startChat(request: StartProjectlessChatRequest): CodeSession {
    const project = this.#chatsProject();
    const now = this.#iso();
    const session: CodeSession = {
      id: this.#deps.newId(),
      projectId: project.id,
      title: request.title ?? NEW_SESSION_TITLE,
      permissionMode: request.permissionMode === 'bypass' ? 'ask' : (request.permissionMode ?? 'ask'),
      toolHost: 'server',
      toolsets: [],
      status: 'idle',
      rules: { edits: false, commands: [], tools: [] },
      messageCount: 0,
      createdAt: now,
      updatedAt: now,
      projectless: true,
      // A Chat-tab chat's settings from its start (server/features/sessions/turn-context.ts).
      assistantId: request.assistantId ?? null,
      knowledgeBaseIds: [...new Set(request.knowledgeBaseIds ?? [])],
      useMemory: request.useMemory ?? true,
      temporary: request.temporary ?? false,
      // The model picked on the Chat tab's New chat screen.
      modelId: request.modelId ?? null,
      commands: null,
      machinesOff: [],
    };
    this.#newSession(session, project);
    return session;
  }

  /** `listProjectlessChats`: the open ones, newest first. */
  chats(): readonly CodeSession[] {
    const held = [...this.#sessions.values()]
      .map((state) => state.session)
      .filter((session) => session.projectId === MOCK_CHATS_PROJECT_ID && session.status !== 'closed')
      .reverse();
    // The imported conversations not opened yet, as their sessions would be; after the ones started here.
    const heldIds = new Set(held.map((session) => session.id));
    const waiting = (this.#deps.importedChats?.() ?? [])
      .filter((chat) => !heldIds.has(chat.sessionId) && !this.#opened.has(chat.sessionId))
      .map((chat) => this.#importedSession(chat));
    const opened = held.filter((session) => this.#opened.has(session.id));
    const started = held.filter((session) => !this.#opened.has(session.id));
    return [...started, ...[...opened, ...waiting].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))];
  }

  /** Whether `sessionId` is a projectless chat (open, closed or imported) of this workspace. */
  isChat(sessionId: Id): boolean {
    try {
      return this.#session(sessionId).session.projectless === true;
    } catch {
      return false;
    }
  }

  /**
   * A voice turn said in a projectless chat (voice mode from the Chat tab's New chat: ./voice.ts): the person's words
   * or the spoken reply, saved in the chat as it is said. False: `sessionId` is no projectless chat.
   */
  appendChatTurn(sessionId: Id, role: 'user' | 'assistant', content: string): boolean {
    if (!this.isChat(sessionId)) return false;
    const state = this.#session(sessionId);
    const id = this.#deps.newId();
    state.messages.push({
      id,
      clientMessageId: id,
      conversationId: sessionId,
      role,
      content,
      status: 'complete',
      position: state.messages.length + 1,
      createdAt: this.#iso(),
      author: { kind: role, id: role === 'user' ? CODE_AUTHOR_IDS.user : CODE_AUTHOR_IDS.assistant },
      ...(role === 'assistant' ? { parts: [{ type: 'text' as const, text: content }] } : {}),
    });
    this.#touch(state, {});
    return true;
  }

  /** `moveProjectlessChat`: into an existing project or a new empty one; its messages go with it. */
  moveChat(sessionId: Id, request: MoveProjectlessChatRequest): CodeSession {
    const state = this.#session(sessionId);
    if (state.session.projectId !== MOCK_CHATS_PROJECT_ID) throw new ApiFailure(codeErrors.sessionNotFound.error);
    const target =
      request.to === 'project'
        ? this.#project(request.projectId).project
        : this.createProject({ name: request.name, scope: 'personal', source: { kind: 'empty' } });
    const { projectless: _projectless, ...rest } = state.session;
    state.session = { ...rest, projectId: target.id, toolsets: ['files', 'commands', 'git', 'tests'] };
    this.#touch(state, {});
    return state.session;
  }

  messages(sessionId: Id): readonly Message[] {
    // A subagent's transcript (its id is its own session's): the crew that holds it.
    const owner = this.#sessions.has(sessionId) ? undefined : this.#crewHolding(sessionId);
    if (owner !== undefined) return owner.messages(sessionId);
    const state = this.#session(sessionId);
    return state.fixture === null ? state.messages : [...state.messages, ...runningListed(sessionId, state.fixture)];
  }

  #crewHolding(subagentId: Id): MockCrew | undefined {
    for (const state of this.#sessions.values()) if (state.crew?.has(subagentId) === true) return state.crew;
    return undefined;
  }

  /** `listCodeSubagents`: the session's crew, as the bar draws it. */
  subagents(sessionId: Id): SubagentList {
    const state = this.#session(sessionId);
    return state.crew?.list() ?? { data: [], allowed: null, workerSpend: null };
  }

  /** `actOnCodeSubagent`: a crew card's pause, resume or stop. */
  actOnSubagent(sessionId: Id, subagentId: Id, op: ActOnCodeSubagentRequest['op']): SubagentNode {
    const node = this.#session(sessionId).crew?.act(subagentId, op) ?? null;
    if (node === null) throw new ApiFailure(codeErrors.subagentNotFound.error);
    return node;
  }

  /** `deleteCodeSession`: to the Trash (server/features/sessions/lifecycle.ts); refused while the session answers. */
  deleteSession(sessionId: Id): null {
    const state = this.#session(sessionId);
    if (isBusy(state)) throw new ApiFailure(codeErrors.sessionRunning.error);
    this.#sessions.delete(sessionId);
    state.session = { ...state.session, status: 'closed', pinnedAt: null };
    this.#trash.set(sessionId, { state, deletedAt: this.#iso() });
    this.#deps.push({ type: 'resource.changed', resource: CODE_CHATS_RESOURCE });
    return null;
  }

  // ── archive and the Trash (server/features/sessions/lifecycle.ts) ─────────────────────────────────

  /** What `updateCodeSession { archived }` (and the old `status: 'closed'`) change on the session. */
  #archived(patch: UpdateCodeSessionRequest): Partial<CodeSession> {
    const archived = patch.archived ?? (patch.status === 'closed' ? true : undefined);
    if (archived === undefined) return {};
    return archived
      ? { archivedAt: this.#iso(), status: 'closed', pinnedAt: null }
      : { archivedAt: null, status: 'idle' };
  }

  /** `listCodeShelf`: the archived sessions, or those in the Trash, the newest first. */
  shelf(shelf: CodeShelf): ListCodeShelfResult {
    const projectName = (session: CodeSession): string | null =>
      session.projectId === MOCK_CHATS_PROJECT_ID
        ? null
        : (this.#projects.get(session.projectId)?.project.name ?? null);
    const entries =
      shelf === 'trash'
        ? [...this.#trash.values()].map(({ state, deletedAt }) => ({
            session: state.session,
            projectName: projectName(state.session),
            purgeAt: new Date(Date.parse(deletedAt) + CODE_TRASH_DAYS * 86_400_000).toISOString(),
          }))
        : [...this.#sessions.values()]
            .map((state) => state.session)
            .filter((session) => (session.archivedAt ?? null) !== null)
            .map((session) => ({ session, projectName: projectName(session), purgeAt: null }));
    const at = (entry: (typeof entries)[number]): string => entry.purgeAt ?? entry.session.archivedAt ?? '';
    return { shelf, entries: entries.sort((a, b) => (at(a) < at(b) ? 1 : at(a) > at(b) ? -1 : 0)) };
  }

  /** `restoreCodeSession`: back from the Trash as it was (archived again when it was). */
  restore(sessionId: Id): CodeSession {
    const held = this.#trash.get(sessionId);
    if (held === undefined) throw new ApiFailure(codeErrors.sessionNotFound.error);
    this.#trash.delete(sessionId);
    this.#sessions.set(sessionId, held.state);
    this.#touch(held.state, { status: (held.state.session.archivedAt ?? null) === null ? 'idle' : 'closed' });
    return held.state.session;
  }

  /** "Delete forever" (one in the Trash) and "Empty trash" (`sessionId` undefined: every one there). */
  purge(sessionId?: Id): PurgeCodeSessionsResult {
    if (sessionId !== undefined && !this.#trash.has(sessionId)) throw new ApiFailure(codeErrors.sessionNotFound.error);
    const doomed = sessionId === undefined ? [...this.#trash.keys()] : [sessionId];
    for (const id of doomed) this.#trash.delete(id);
    return { purged: doomed.length };
  }

  /** `clearCodeSession`: the same session, its messages so far behind the divider. */
  clear(sessionId: Id): CodeSession {
    const state = this.#session(sessionId);
    if (isBusy(state)) throw new ApiFailure(codeErrors.streamInProgress.error);
    this.#touch(state, { clearedAt: this.#iso() });
    return state.session;
  }

  /** `setCodeMessageFeedback`: the reply (by its id or reply id) rated, or unrated with null; false: no such reply. */
  rate(sessionId: Id, messageId: Id, feedback: MessageFeedback | null): boolean {
    const state = this.#session(sessionId);
    const at = state.messages.findIndex(
      (message) => message.role === 'assistant' && (message.id === messageId || message.replyId === messageId),
    );
    const found = state.messages[at];
    if (found === undefined) return false;
    const { feedback: _previous, ...rest } = found;
    state.messages[at] = feedback === null ? rest : { ...rest, feedback };
    return true;
  }

  updateSession(sessionId: Id, patch: UpdateCodeSessionRequest): CodeSession {
    const state = this.#session(sessionId);
    if (patch.claudeAccountId !== undefined) checkClaudePick(state.session, patch.claudeAccountId);
    if (patch.accountPick !== undefined) state.accountPicks = withAccountPick(state.accountPicks, patch.accountPick);
    if (patch.permissionMode === 'bypass' && state.session.toolHost === 'server') {
      throw new ApiFailure(codeErrors.bypassRefused.error);
    }
    if (patch.permissionMode !== undefined && patch.permissionMode !== 'bypass')
      state.gate.setMode(patch.permissionMode);
    // A projectless chat's project to work in (server/features/sessions/working-project.ts); a project's own: refused.
    if (patch.workingProjectId !== undefined && state.session.projectless !== true)
      throw new ApiFailure(codeErrors.workingProjectOwn.error);
    const working =
      patch.workingProjectId === undefined || patch.workingProjectId === null
        ? null
        : this.#project(patch.workingProjectId).project;
    this.#touch(state, {
      ...(patch.workingProjectId === undefined
        ? {}
        : { workingProject: working === null ? null : { id: working.id, name: working.name } }),
      ...(patch.title === undefined ? {} : { title: patch.title }),
      ...(patch.permissionMode === undefined ? {} : { permissionMode: patch.permissionMode }),
      ...(patch.modelId === undefined ? {} : { modelId: patch.modelId }),
      ...(patch.effort === undefined ? {} : { effort: patch.effort }),
      ...(patch.claudeAccountId === undefined ? {} : { claudeAccountId: patch.claudeAccountId }),
      ...(patch.assistantId === undefined ? {} : { assistantId: patch.assistantId }),
      ...(patch.knowledgeBaseIds === undefined ? {} : { knowledgeBaseIds: [...new Set(patch.knowledgeBaseIds)] }),
      ...(patch.useMemory === undefined ? {} : { useMemory: patch.useMemory }),
      // How its commands run, and the machines turned off (Session settings).
      ...(patch.commands === undefined ? {} : { commands: patch.commands }),
      ...(patch.machinesOff === undefined ? {} : { machinesOff: [...patch.machinesOff] }),
      // A pin keeps its time when pinned again (server/features/sessions/pins.ts).
      ...(patch.pinned === undefined
        ? {}
        : { pinnedAt: patch.pinned ? (state.session.pinnedAt ?? this.#pinAt()) : null }),
      // Archive replaced Close (server/features/sessions/lifecycle.ts).
      ...this.#archived(patch),
    });
    return state.session;
  }

  /**
   * `listCodeSessionClaudeConversations`: the chat's Claude Code conversations (the mock: its original one and a fresh
   * one started from a summary, which its next turn continues until another is picked).
   */
  claudeConversations(sessionId: Id): ListCodeSessionClaudeConversationsResult {
    this.#session(sessionId);
    const now = this.#deps.now();
    const current = this.#conversationOf.get(sessionId) ?? MOCK_CLAUDE_CONVERSATIONS.fresh;
    const conversations = [
      { engineSessionId: MOCK_CLAUDE_CONVERSATIONS.fresh, lastAt: new Date(now - 60_000).toISOString(), turns: 2 },
      {
        engineSessionId: MOCK_CLAUDE_CONVERSATIONS.original,
        lastAt: new Date(now - 86_400_000).toISOString(),
        turns: 41,
      },
    ];
    return {
      sessionId,
      conversations: conversations.map((each) => ({
        ...each,
        current: each.engineSessionId === current,
        available: true,
      })),
    };
  }

  /** `continueCodeSessionClaudeConversation`: the chat's next turn continues that one. */
  continueClaudeConversation(sessionId: Id, engineSessionId: string): ListCodeSessionClaudeConversationsResult {
    const listed = this.claudeConversations(sessionId);
    if (!listed.conversations.some((each) => each.engineSessionId === engineSessionId))
      throw new ApiFailure(codeErrors.sessionNotFound.error);
    this.#conversationOf.set(sessionId, engineSessionId);
    return this.claudeConversations(sessionId);
  }

  readonly #conversationOf = new Map<Id, string>();

  /** `getCodeSessionClaudeAccounts`: the Claude accounts the chat may run as (./code-claude-accounts.ts). */
  claudeAccounts(sessionId: Id): GetCodeSessionClaudeAccountsResult {
    return claudeAccountsOf(this.#session(sessionId).session);
  }

  /** `getCodeSessionAccountPicks`: the API accounts the chat may pick per platform (./code-account-picks.ts). */
  accountPicks(sessionId: Id): GetCodeSessionAccountPicksResult {
    const state = this.#session(sessionId);
    return accountPicksOf(sessionId, this.harnessOf(sessionId), state.accountPicks);
  }

  /** The harness switch (`setCodeSessionRunsOn { claudeCode }`); answers the chat's engine now, null: not on it. */
  setClaudeCode(sessionId: Id, on: boolean): CodeSessionEngine | null {
    const state = this.#session(sessionId);
    state.claudeCode = on;
    state.harness = null;
    return this.claudeEngine(sessionId);
  }

  /** Convert harness (`setCodeSessionRunsOn { harness }`): the chat's engine now (this app's agent: `agent`). */
  setHarness(sessionId: Id, harness: ChatHarnessId): CodeSessionEngine {
    const state = this.#session(sessionId);
    state.claudeCode = harness === 'claude-code';
    state.harness = harness === 'opencode' || harness === 'codex' ? harness : null;
    return this.claudeEngine(sessionId) ?? { kind: 'agent' };
  }

  /** The chat's harness by id (the runs-on answer's `harness`). */
  harnessOf(sessionId: Id): ChatHarnessId {
    const state = this.#session(sessionId);
    return state.harness ?? (state.claudeCode ? 'claude-code' : 'cuck-code');
  }

  /** The chat's engine while it was switched to Claude Code or another harness here; null: it was not. */
  claudeEngine(sessionId: Id): CodeSessionEngine | null {
    const state = this.#session(sessionId);
    if (state.harness === 'opencode') return openCodeEngineOf(state.accountPicks);
    if (state.harness !== null) return harnessEngineOf(state.harness);
    return state.claudeCode ? claudeEngineOf(state.session) : null;
  }

  #lastPinMs = 0;
  /** A pin's time, always after the last pin's (two pins in one millisecond still have an order). */
  #pinAt(): string {
    this.#lastPinMs = Math.max(this.#deps.now(), this.#lastPinMs + 1);
    return new Date(this.#lastPinMs).toISOString();
  }

  /** `listPinnedCodeSessions`: every open pinned session across projects, the newest pin first. */
  pinned(): readonly PinnedCodeSession[] {
    return [...this.#sessions.values()]
      .map((state) => state.session)
      .filter((session) => (session.pinnedAt ?? null) !== null && session.status !== 'closed')
      .sort((a, b) => ((a.pinnedAt ?? '') < (b.pinnedAt ?? '') ? 1 : (a.pinnedAt ?? '') > (b.pinnedAt ?? '') ? -1 : 0))
      .map((session) => ({
        session,
        projectName:
          session.projectId === MOCK_CHATS_PROJECT_ID
            ? null
            : (this.#projects.get(session.projectId)?.project.name ?? null),
      }));
  }

  /**
   * The chat strip's entries (server/features/sessions/chat-strip.ts): every open session, its state, its recency
   * (its newest reply's end, else its start) and whether a reply ended since it was last opened. Unordered.
   */
  chatStripEntries(): readonly CodeChatStripEntry[] {
    return [...this.#sessions.values()]
      .filter((state) => state.session.status !== 'closed')
      .map((state) => {
        const { session } = state;
        const projectless = session.projectId === MOCK_CHATS_PROJECT_ID;
        const activityAt = state.activityAt ?? session.createdAt;
        const status: CodeChatStripStatus =
          session.status === 'running' || session.status === 'waiting' ? session.status : 'idle';
        return {
          sessionId: session.id,
          projectId: session.projectId,
          projectName: projectless ? null : (this.#projects.get(session.projectId)?.project.name ?? null),
          projectless,
          title: session.title,
          status,
          activityAt,
          unseen: state.activityAt !== null && (state.seenAt === null || state.activityAt > state.seenAt),
        };
      });
  }

  /** `markCodeSessionSeen`: the session's strip dot clears. */
  markSeen(sessionId: Id): MarkCodeSessionSeenResult {
    const state = this.#session(sessionId);
    state.seenAt = this.#iso();
    this.#deps.push({ type: 'resource.changed', resource: CODE_CHATS_RESOURCE });
    return { sessionId, seenAt: state.seenAt };
  }

  #touch(state: SessionState, patch: Partial<CodeSession>): void {
    const rules = state.gate.sessionRules();
    state.session = {
      ...state.session,
      ...patch,
      rules: { edits: rules.edits, commands: rules.commands, tools: rules.tools },
      messageCount: state.messages.length,
      updatedAt: this.#iso(),
    };
    this.#deps.push({ type: 'code.session.updated', session: state.session });
    this.#deps.push({ type: 'resource.changed', resource: CODE_CHATS_RESOURCE });
  }

  /** A message sent while the reply streams: it lands before the reply's next part (or at its end); none: idle. */
  steer(
    sessionId: Id,
    request: { readonly clientMessageId: string; readonly content: string },
  ): { readonly status: 'queued' | 'idle'; readonly replyId: Id | null } {
    const state = this.#session(sessionId);
    if (!state.streaming || state.replyId === null) return { status: 'idle', replyId: null };
    if (!state.steers.some((steer) => steer.id === request.clientMessageId))
      state.steers.push({ id: request.clientMessageId, text: request.content, sentAt: this.#iso() });
    return { status: 'queued', replyId: state.replyId };
  }

  respondPermission(sessionId: Id, requestId: Id, decision: PermissionDecision): PermissionRequestPart {
    const state = this.#session(sessionId);
    const pending = state.permissions.get(requestId);
    if (!pending) throw new ApiFailure(codeErrors.permissionNotPending.error);
    state.permissions.delete(requestId);
    const part: PermissionRequestPart = {
      ...pending.part,
      status: decision === 'deny' ? 'denied' : 'allowed',
      decision,
    };
    pending.locate.update(part);
    pending.resolve(decision);
    return part;
  }

  decideEdit(sessionId: Id, editId: Id, body: DecideCodeEditRequest): FileEditPart {
    const state = this.#session(sessionId);
    const pending = state.edits.get(editId);
    if (!pending) throw new ApiFailure(codeErrors.editNotPending.error);
    const named = new Map(body.hunks?.map((hunk) => [hunk.index, hunk.decision]));
    const whole: HunkDecision | null =
      body.decision === 'accept' ? 'accepted' : body.decision === 'reject' ? 'rejected' : null;
    const part: FileEditPart = {
      ...pending.part,
      // Accept all / Reject all decide only the hunks still waiting (as the engine: server/features/sessions/edits.ts).
      hunks: pending.part.hunks.map((hunk) => ({
        ...hunk,
        decision: named.get(hunk.index) ?? (hunk.decision === 'pending' ? whole : null) ?? hunk.decision,
      })),
    };
    pending.part = part;
    pending.locate.update(part);
    if (part.hunks.every((hunk) => hunk.decision !== 'pending')) {
      state.edits.delete(editId);
      pending.resolve(part);
    }
    return part;
  }

  /** The mock shows a pending edit as its `file_edit` card only (decided per hunk there): no hunk card waits. */
  reviewHunk(sessionId: Id): never {
    this.#session(sessionId);
    throw new ApiFailure(codeErrors.hunkNotPending.error);
  }

  async restoreCheckpoint(sessionId: Id, checkpointId: Id): Promise<RestoreCodeCheckpointResult> {
    const state = this.#session(sessionId);
    if (state.session.toolHost === 'client') throw new ApiFailure(codeErrors.clientRestore.error);
    const location = state.checkpoints.get(checkpointId);
    const message = state.messages.find((candidate) => candidate.id === location?.messageId);
    const part = message?.parts?.[location?.index ?? -1];
    if (!location || part?.type !== 'checkpoint') throw new ApiFailure(codeErrors.checkpointNotFound.error);
    const project = this.#project(state.session.projectId);
    const restored = unwrap(
      await call(project.host, this.#deps.newId(), 'checkpoint.restore', { checkpointId }, { grant: true }),
    );
    const checkpoint = { ...part, restoredAt: this.#iso() };
    location.update(checkpoint);
    this.#changed(project, [...restored.output.restored, ...restored.output.deleted]);
    return { checkpoint, restored: restored.output.restored, deleted: restored.output.deleted };
  }

  /**
   * Back to before the turn `messageId` belongs to (the person's words or the reply), as the server does: it and every
   * later message leave the conversation, and/or its checkpoint restores the files (`asked`; absent: both when the
   * turn has a checkpoint, else the conversation only).
   */
  async rewind(sessionId: Id, messageId: Id, asked?: CodeRewindRestore): Promise<RewindCodeSessionResult> {
    const state = this.#session(sessionId);
    if (state.streaming) throw new ApiFailure(codeErrors.streamInProgress.error);
    let start = state.messages.findIndex((message) => message.id === messageId);
    if (start < 0) throw new ApiFailure(codeErrors.messageNotFound.error);
    if (state.messages[start]?.role === 'assistant' && state.messages[start - 1]?.role === 'user') start -= 1;
    const checkpoint = state.messages
      .slice(start)
      .flatMap((message) => message.parts ?? [])
      .find((part) => part.type === 'checkpoint');
    const restore = asked ?? (checkpoint?.type === 'checkpoint' ? 'conversation_and_files' : 'conversation');
    const project = this.#project(state.session.projectId);
    let files: { restored: string[]; deleted: string[] } = { restored: [], deleted: [] };
    if (restore !== 'conversation') {
      if (checkpoint?.type !== 'checkpoint') throw new ApiFailure(codeErrors.checkpointNotFound.error);
      const restored = unwrap(
        await call(
          project.host,
          this.#deps.newId(),
          'checkpoint.restore',
          { checkpointId: checkpoint.checkpointId },
          { grant: true },
        ),
      );
      files = { restored: [...restored.output.restored], deleted: [...restored.output.deleted] };
      this.#changed(project, [...files.restored, ...files.deleted]);
    }
    if (restore === 'files') return { ...files, droppedMessageIds: [], restore, continues: null };
    const dropped = state.messages.splice(start).map((message) => message.id);
    this.#touch(state, { messageCount: state.messages.length });
    return { ...files, droppedMessageIds: dropped, restore, continues: 'exact' };
  }

  /**
   * Another version of a message on show. The mock keeps versions only for an imported chat's words (what the import
   * leaves, ./imported-chats.ts): the chosen version's words and reply replace the ones on show; anywhere else the one
   * on show stays.
   */
  switchVersion(sessionId: Id, messageId: Id): SwitchCodeMessageVersionResult {
    const state = this.#session(sessionId);
    if (state.streaming) throw new ApiFailure(codeErrors.streamInProgress.error);
    const group = this.#versions.get(sessionId)?.find((one) => one.ids.includes(messageId));
    if (group !== undefined) {
      const at = state.messages.findIndex((message) => group.ids.includes(message.id));
      const tail = group.tails[group.ids.indexOf(messageId)];
      if (at < 0 || tail === undefined) throw new ApiFailure(codeErrors.messageNotFound.error);
      if (state.messages[at]?.id === messageId) return { continues: null };
      state.messages.splice(at, tail.length, ...tail);
      this.#touch(state, { messageCount: state.messages.length });
      return { continues: 'exact' };
    }
    if (!state.messages.some((message) => message.id === messageId))
      throw new ApiFailure(codeErrors.messageNotFound.error);
    return { continues: null };
  }

  /** The sample's starting context (the mock builds no system prompt). */
  startingContext(sessionId: Id): CodeStartingContext {
    this.#session(sessionId);
    return SAMPLE_STARTING_CONTEXT;
  }

  submitToolResult(sessionId: Id, callId: Id, result: CodeToolResult): null {
    const state = this.#session(sessionId);
    const pending = state.tools.get(callId);
    if (!pending) throw new ApiFailure(codeErrors.toolCallNotPending.error);
    state.tools.delete(callId);
    pending.resolve(
      result.ok
        ? ({ ok: true, output: result.output } as unknown as ToolResult)
        : { ok: false, error: { code: result.error.code, message: result.error.message } },
    );
    return null;
  }

  // ── the agent's reply stream ──────────────────────────────────────────────────────────────────────

  /** Plays one agent turn as a reply stream (StreamEvents; deltas to `deltaSink`). */
  async stream(
    sessionId: Id,
    request: {
      readonly clientMessageId: string;
      readonly assistantClientMessageId: string;
      readonly content: string;
      readonly snapshot?: boolean;
      /** What the person has in front of them (the canvas's document: `documentId`). */
      readonly context?: { readonly documentId?: Id };
      readonly attachmentIds?: readonly Id[];
    },
    ctx: CodeStreamContext,
    deltaSink: DeltaSink,
  ): Promise<StreamOutcome> {
    const state = this.#session(sessionId);
    const fixture = state.fixture;
    // A page re-attaching to a big session's running reply (./code-long-sessions.ts).
    if (fixture?.ended === null && request.assistantClientMessageId === fixture.script.runKey)
      return streamRunning(
        sessionId,
        fixture,
        request,
        {
          signal: ctx.signal,
          onEvent: ctx.onEvent,
          stopped: () => ctx.stop()?.kind === 'cancel',
          latency: (ms) => this.#deps.latency(ms),
        },
        deltaSink,
        () => {
          const { answeringReplyId: _answering, ...rest } = state.session;
          state.session = rest;
          this.#touch(state, { status: 'idle' });
        },
      );
    if (request.content.trim().length === 0) throw new ApiFailure(codeErrors.emptyContent.error);
    if (state.streaming) throw new ApiFailure(codeErrors.streamInProgress.error);
    // The files the person attached show under their words, as the server's `attachment` parts do.
    const files = (request.attachmentIds ?? []).map((id) => {
      const found = this.#deps.attachment?.(id);
      if (found === undefined) throw new ApiFailure(codeErrors.uploadMissing.error);
      return found;
    });
    const { signal } = ctx;
    await sleep(this.#deps.latency(MOCK_TIMING.streamAcceptMs), signal);
    if (ctx.plan === 'errorBeforeStart') throw new ApiFailure(codeErrors.tool('unavailable', '').error);
    state.streaming = true;
    const project = this.#project(state.session.projectId);
    const docId = request.assistantClientMessageId;
    state.replyId = docId;
    const user: Message = {
      id: this.#deps.newId(),
      clientMessageId: request.clientMessageId,
      conversationId: sessionId,
      role: 'user',
      content: request.content,
      status: 'complete',
      position: state.messages.length + 1,
      createdAt: this.#iso(),
      author: { kind: 'user', id: CODE_AUTHOR_IDS.user },
      ...(files.length === 0
        ? {}
        : { parts: files.map((attachment): MessagePart => ({ type: 'attachment', attachment })) }),
    };
    state.messages.push(user);
    ctx.onEvent({ type: 'message.accepted', message: user });
    let assistant: Message = {
      id: this.#deps.newId(),
      clientMessageId: docId,
      conversationId: sessionId,
      role: 'assistant',
      content: '',
      status: 'streaming',
      position: state.messages.length + 1,
      createdAt: this.#iso(),
      author: { kind: 'assistant', id: CODE_AUTHOR_IDS.assistant },
      parts: [],
    };
    state.messages.push(assistant);
    const store = () => {
      const index = state.messages.findIndex((message) => message.id === assistant.id);
      if (index >= 0) state.messages[index] = assistant;
    };
    deltaSink({ type: 'stream.open', docId, initialText: '' });
    ctx.onEvent({ type: 'message.created', message: assistant });
    this.#touch(state, { status: 'running' });
    const slow = ctx.plan === 'slow' ? MOCK_TIMING.slowTokenFactor : 1;
    let seq = 0;
    const parts = (): MessagePart[] => [...(assistant.parts ?? [])];
    // Its words among its parts, as the server places them (src/api/contract/stream.ts): a text part where a stretch
    // begins, its deltas into that stretch's own render document (../reply-text-docs.ts).
    const texts = new ReplyTextDocs(docId, deltaSink);
    const quietPart = (index: number, part: MessagePart): void => {
      const next = parts();
      next[index] = part;
      assistant = { ...assistant, parts: next };
      store();
    };
    const setPart = (index: number, part: MessagePart): void => {
      quietPart(index, part);
      if (!state.streaming) return;
      texts.part(index, part);
      ctx.onEvent({ type: 'message.part', messageId: assistant.id, index, part });
    };
    /** The stretch of words being said: its part's index and its text so far. */
    let saying: { readonly index: number; text: string } | null = null;
    /** Something else follows the words: their part is sent again whole. */
    const endSaying = (): void => {
      if (saying === null) return;
      const { index, text } = saying;
      saying = null;
      setPart(index, { type: 'text', text });
    };
    // The messages sent while it streams land before its next part, as the server's agent takes them at a step.
    const landSteers = (): void => {
      if (state.steers.length > 0) endSaying();
      for (const steer of state.steers.splice(0)) {
        const at = parts().length;
        setPart(at, {
          type: 'steer',
          id: steer.id,
          text: steer.text,
          status: 'delivered',
          sentAt: steer.sentAt,
          afterStep: at,
          nextReplyId: null,
        });
      }
    };
    const locate = (index: number): PartLocation => {
      const messageId = assistant.id;
      return {
        messageId,
        index,
        update: (part) => {
          if (messageId === assistant.id && state.streaming) setPart(index, part);
          else {
            const at = state.messages.findIndex((message) => message.id === messageId);
            const target = state.messages[at];
            if (!target) return;
            const next = [...(target.parts ?? [])];
            next[index] = part;
            state.messages[at] = { ...target, parts: next };
          }
        },
      };
    };
    const pace = (ms: number) => sleep(this.#deps.latency(ms * slow), signal);
    state.gate.setAsk(async (permission, askSignal) => {
      const part: PermissionRequestPart = {
        type: 'permission_request',
        id: permission.requestId,
        action: permission.category,
        tool: permission.tool,
        target: permission.target,
        cwd: permission.cwd ?? null,
        sessionRule: permission.sessionRule,
        options: permission.options,
        status: 'pending',
        decision: null,
      };
      const index = await io.part(part);
      this.#touch(state, { status: 'waiting' });
      const decision = await waitFor<PermissionDecision>(askSignal, (resolve) => {
        state.permissions.set(part.id, { resolve, part, locate: locate(index) });
      });
      this.#touch(state, { status: 'running' });
      return decision;
    });
    const io: AgentTurnIo = {
      toolHost: state.session.toolHost,
      toolsets: new Set(state.session.toolsets),
      mode: () => state.session.permissionMode,
      say: async (text) => {
        if (ctx.plan === 'empty') return;
        const chunks = text.match(/\S+\s*|\s+/g) ?? [];
        const lead = assistant.content === '' ? '' : '\n\n';
        if (saying === null && chunks.length > 0) {
          saying = { index: parts().length, text: '' };
          setPart(saying.index, { type: 'text', text: '' });
        }
        for (const [index, chunk] of chunks.entries()) {
          const delta = index === 0 ? lead + chunk : chunk;
          seq += 1;
          assistant = { ...assistant, content: assistant.content + delta };
          if (saying !== null) {
            saying.text += delta;
            quietPart(saying.index, { type: 'text', text: saying.text });
          } else store();
          texts.append(seq, delta);
          await pace(CODE_TIMING.chunkMs);
        }
        if (ctx.plan === 'errorMidStream') throw new ApiFailure(codeErrors.tool('server', '').error);
      },
      part: async (part) => {
        endSaying();
        landSteers();
        const index = parts().length;
        setPart(index, part);
        if (part.type === 'checkpoint') state.checkpoints.set(part.checkpointId, locate(index));
        await pace(CODE_TIMING.chunkMs);
        return index;
      },
      update: async (index, part) => {
        setPart(index, part);
        await Promise.resolve();
      },
      awaitEdit: async (index, part) => {
        this.#touch(state, { status: 'waiting' });
        const decided = await waitFor<FileEditPart>(signal, (resolve) => {
          state.edits.set(part.id, { resolve, part, locate: locate(index) });
        });
        this.#touch(state, { status: 'running' });
        return decided;
      },
      authorize: async (tool, command) => {
        if (state.session.toolHost === 'client') return true;
        const probe = { id: this.#deps.newId(), tool, input: { command } } as ToolCall;
        const verdict = await state.gate.decide(probe, { target: command, command, cwd: '.' }, signal);
        this.#touch(state, {});
        return verdict.allowed;
      },
      call: async <T extends ToolName>(
        tool: T,
        input: ToolInput<T>,
        options: AgentToolOptions = {},
      ): Promise<ToolResult<T>> => {
        await pace(CODE_TIMING.toolMs);
        const id = this.#deps.newId();
        let result: ToolResult<T>;
        if (state.session.toolHost === 'client') {
          ctx.onEvent({
            type: 'tool.request',
            messageId: assistant.id,
            call: {
              id,
              tool,
              input: input as Readonly<Record<string, unknown>>,
              protocol: formatVersion(TOOL_PROTOCOL_VERSION),
            },
          });
          this.#touch(state, { status: 'waiting' });
          result = await waitFor<ToolResult>(signal, (resolve) => {
            state.tools.set(id, { resolve });
          });
          this.#touch(state, { status: 'running' });
        } else {
          // Ungranted edits only pass in acceptEdits or bypass: `ask` proposes them first, `plan` changes nothing.
          const mode = state.session.permissionMode;
          if (options.grant !== true && EDIT_TOOLS.has(tool) && (mode === 'ask' || mode === 'plan')) {
            result = { ok: false, error: { code: 'permission_denied', message: '' } };
          } else {
            result = await call(project.host, id, tool, input, {
              signal,
              grant: options.grant === true,
              ...(options.onEvent === undefined ? {} : { onEvent: options.onEvent }),
            });
          }
        }
        if (result.ok && WRITE_TOOLS.has(tool)) {
          const path = (input as ToolInput<'fs.write'>).path;
          this.#changed(project, [path]);
          this.#diagnose(project, path, project.host.fs.text(path) ?? '');
        }
        return result;
      },
      output: (streamId, stream, data) => {
        this.#output(project, streamId, stream, data);
      },
      newId: () => this.#deps.newId(),
      now: () => this.#iso(),
      crew: {
        signal,
        pace,
        begin: (allowed, parent) => {
          state.crew = new MockCrew({
            now: () => this.#iso(),
            newId: () => this.#deps.newId(),
            allowed,
            ...(parent === undefined ? {} : { parent }),
            changed: (crew) => {
              this.#deps.push({ type: 'code.crew', sessionId, crew });
            },
          });
          return state.crew;
        },
        ask: async (part) => {
          const index = await io.part(part);
          this.#touch(state, { status: 'waiting' });
          const decision = await waitFor<PermissionDecision>(signal, (resolve) => {
            state.permissions.set(part.id, { resolve, part, locate: locate(index) });
          });
          this.#touch(state, { status: 'running' });
          return decision;
        },
      },
    };
    const finish = (status: 'complete' | 'stopped'): StreamOutcome => {
      // A message that came after the last part still lands in the mock (the server starts the next reply with it).
      if (status === 'complete') landSteers();
      assistant = { ...assistant, status };
      store();
      texts.end(status, assistant.parts);
      deltaSink({ type: 'stream.end', docId, status, content: texts.used ? '' : assistant.content });
      const event = status === 'complete' ? ('message.completed' as const) : ('message.stopped' as const);
      ctx.onEvent({ type: event, message: assistant });
      return status === 'complete'
        ? { kind: 'completed', message: assistant }
        : { kind: 'stopped', message: assistant };
    };
    try {
      if (ctx.plan === 'loading') await pace(8_000);
      // On Claude Code as an account that is out of usage: the reply says so and nothing runs in its place.
      const out = state.claudeCode ? claudeOutOf(state.session) : null;
      if (out !== null) {
        await io.say(claudeRanOutText(out));
        throw claudeOutFailure();
      }
      await runAgentTurn(request.content, io);
      // A projectless chat asked for a draft: its reply writes the document the canvas opens beside it.
      const written =
        state.session.projectless === true
          ? ((await this.#deps.canvasPart?.(request.content, sessionId, request.context?.documentId)) ?? null)
          : null;
      if (written !== null) await io.part(written);
      // The classifier flagged it: the verdict rides the reply, and a withheld one loses its words and parts.
      const safety = state.session.projectless === true ? (this.#deps.safetyOf?.(request.content) ?? null) : null;
      if (safety !== null)
        assistant =
          safety.action === 'withhold' ? { ...assistant, content: '', parts: [], safety } : { ...assistant, safety };
      return finish('complete');
    } catch (error) {
      const stop = ctx.stop();
      if (signal.aborted && stop?.kind !== 'refuse') return finish('stopped');
      const body =
        stop?.kind === 'refuse'
          ? stop.error
          : error instanceof ApiFailure
            ? error.body
            : codeErrors.tool('server', '').error;
      assistant = { ...assistant, status: 'error', error: body };
      store();
      texts.end('error', assistant.parts);
      deltaSink({ type: 'stream.end', docId, status: 'error', content: texts.used ? '' : assistant.content });
      ctx.onEvent({ type: 'message.error', messageId: assistant.id, error: body });
      return { kind: 'error', error: body, partial: assistant };
    } finally {
      state.streaming = false;
      state.replyId = null;
      state.steers.length = 0;
      state.crew?.stopAll();
      state.gate.setAsk(undefined);
      for (const [requestId, pending] of state.permissions) {
        pending.locate.update({ ...pending.part, status: 'denied' });
        state.permissions.delete(requestId);
      }
      state.edits.clear();
      state.tools.clear();
      // A reply ended: the chat strip's news (a dot until the person opens the chat).
      state.activityAt = this.#iso();
      this.#touch(state, { status: 'idle' });
    }
  }
}
