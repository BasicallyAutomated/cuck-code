/**
 * The kit's data and realtime transport adapter (A1.11). Two seams, both implemented by the host, never by the kit:
 *  - `RealtimeTransport` (below): channels with offsets, so a dropped connection resumes where it left off
 *    (A1.12's terminal resume). The app implements it over the server's WebSocket; the AutoHUB plugin over SSE plus
 *    POST (H.7); tests over an in-memory log.
 *  - `CodeWorkspaceBackend` (moved here from src/app/code/workspace-backend.ts): everything the Code tab does to a
 *    project, whoever runs the tools.
 *
 * `CodeWorkspaceBackend` has two implementations, picked per project when the tab opens one:
 *  - the server's sandbox (src/features/code/backend/server-backend.ts): the Code API's REST endpoints, its
 *    realtime `code.*` events and actions, and server-hosted agent sessions;
 *  - desktop local mode (src/app/code/local/local-workspace.ts): the desktop app's Rust tool host on the folder the user
 *    granted (`Platform.localTools`), tool calls of protocol v1, and client-hosted agent sessions (`runLocalTurn`).
 * The tab's hooks only ever see this interface, so a third host (a remote dev box, a container per branch) is one
 * more implementation. `dispose()` ends everything the backend opened (terminals, runs, the local host): the tab
 * calls it when it leaves the project or unmounts.
 */
import type {
  CodeDiagnostic,
  CodeDiffQuery,
  CodeFile,
  CodeFileList,
  CodeFileWritten,
  CodeFolderCreated,
  CodeLspMethod,
  CodeLspResult,
  CodePosition,
  CodeSearchQuery,
  CodeSearchResult,
  CodeTestRun,
  CodeToolHostKind,
  CodeTreeListing,
  CodeUploadConflictChoice,
  CodeUploadPlaced,
  CommitCodeRequest,
  CreateCodeBranchRequest,
  CreateCodeFolderRequest,
  GitBranchListOutput,
  GitBranchOutput,
  GitCommitOutput,
  GitDiffOutput,
  GitStatusOutput,
  PermissionDecision,
  PermissionMode,
  ApiErrorBody,
  PermissionRequestPart,
  SendCodeMessageRequest,
  StreamLifecycleEvent,
  StreamOutcome,
  SwitchCodeBranchRequest,
  WriteCodeFileRequest,
} from '../contract/app-contract.generated.ts';

/** A stream of text chunks (terminal or test output, escape sequences included). */
export interface OutputSource {
  subscribe(listener: (data: string) => void): () => void;
}

/** One terminal (a PTY on the project's tool host). */
export interface WorkspaceTerminal {
  readonly id: string;
  readonly shell: string;
  /** Output as the PTY writes it (what arrived before a subscribe is the caller's to keep: `scrollback()`). */
  readonly output: OutputSource;
  /** Everything written so far (capped), to repaint a terminal that remounts. */
  scrollback(): string;
  input(data: string): void;
  resize(cols: number, rows: number): void;
  /** The shell ended (its exit code, null when unknown). */
  onExit(listener: (exitCode: number | null) => void): () => void;
  close(): Promise<void>;
}

/** One test run: its state as it changes (cases as they finish, then the result) and its output. */
export interface WorkspaceTestRun {
  readonly id: string;
  current(): CodeTestRun;
  subscribe(listener: (run: CodeTestRun) => void): () => void;
  readonly output: OutputSource;
  /** Everything the runner printed so far (capped). */
  log(): string;
  cancel(): Promise<void>;
}

/** The language-server proxy (`CAPABILITIES.code.languageServer`); null on a backend without one. */
export interface WorkspaceLanguage {
  diagnostics(signal?: AbortSignal): Promise<readonly CodeDiagnostic[]>;
  /** A file's whole new list of diagnostics (empty: none left). */
  onDiagnostics(listener: (path: string, diagnostics: readonly CodeDiagnostic[]) => void): () => void;
  /** Keeps the server's copy of an open document in sync (`version` increases per change). */
  open(path: string, text: string, version: number): void;
  change(path: string, text: string, version: number): void;
  close(path: string): void;
  /** Hover, completion or definition at a position; null: nothing there (or no answer in time). */
  request(
    method: CodeLspMethod,
    path: string,
    position: CodePosition,
    signal?: AbortSignal,
  ): Promise<CodeLspResult | null>;
}

/** One agent turn in flight. */
export interface WorkspaceAgentTurn {
  /** Where the reply's text streams (the assistant message's client id: a markdown render document). */
  readonly docId: string;
  readonly done: Promise<StreamOutcome>;
  /** Stops the reply (the person's Stop). */
  cancel(): void;
  /**
   * Stops following the reply and leaves it running (the view went away): no stop is sent, and a view that opens the
   * session again re-attaches to it. `done` then settles as a `cancelled` error.
   */
  detach(): void;
}

/** How a file the tree uploads ends: placed (or skipped), stopped by `cancel()`, or refused (never a rejection). */
export type WorkspaceUploadOutcome =
  | { readonly kind: 'placed'; readonly placed: CodeUploadPlaced }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'error'; readonly error: ApiErrorBody };

/** One file the tree is uploading into the project. */
export interface WorkspaceUpload {
  readonly done: Promise<WorkspaceUploadOutcome>;
  cancel(): void;
}

/** Where an uploaded file goes, and what to do when the name is taken (`ask`: answered `conflict`). */
export interface WorkspaceUploadTarget {
  readonly path: string;
  readonly onConflict: CodeUploadConflictChoice;
}

/** The local tool host's own permission prompts (client-hosted sessions), as `permission_request` parts. */
export interface WorkspaceHostPermissions {
  subscribe(listener: (part: PermissionRequestPart) => void): () => void;
  answer(requestId: string, decision: PermissionDecision): Promise<void>;
  /** Mirrors the session's mode on the local host (never `bypass`). */
  setMode(mode: PermissionMode): Promise<void>;
}

export interface CodeWorkspaceBackend {
  readonly kind: 'server' | 'local';
  readonly projectId: string;
  /** Where an agent session on this backend runs its tools. */
  readonly toolHost: CodeToolHostKind;
  listDir(path: string | undefined, signal?: AbortSignal): Promise<CodeTreeListing>;
  /** "Go to file": paths holding `q`'s characters in order. */
  listFiles(q: string, signal?: AbortSignal): Promise<CodeFileList>;
  readFile(path: string, signal?: AbortSignal): Promise<CodeFile>;
  /**
   * A file's raw bytes, for the viewers of pictures, media, models and textures. Absent: this host cannot hand bytes
   * over (a file that is not text is then said to have no preview). Rejects `validation` for a file too large.
   */
  readonly readBytes?: (path: string, signal?: AbortSignal) => Promise<Blob>;
  writeFile(body: WriteCodeFileRequest): Promise<CodeFileWritten>;
  /** "New folder" in the file tree (nested paths make their parents); absent: this host offers no new folder. */
  readonly createFolder?: (body: CreateCodeFolderRequest) => Promise<CodeFolderCreated>;
  /**
   * "Upload" in the file tree: a file's bytes (text or binary) put into the project at `target.path`, with progress
   * from 0 to 1; absent: this host offers no upload (a new file still works, through `writeFile`).
   */
  readonly uploadFile?: (
    file: Blob,
    target: WorkspaceUploadTarget,
    onProgress: (fraction: number) => void,
  ) => WorkspaceUpload;
  search(query: CodeSearchQuery, signal?: AbortSignal): Promise<CodeSearchResult>;
  gitStatus(signal?: AbortSignal): Promise<GitStatusOutput>;
  gitDiff(query: CodeDiffQuery, signal?: AbortSignal): Promise<GitDiffOutput>;
  /** Hooks run only when the project's `runGitHooks` is on (the backend enforces it). */
  commit(body: CommitCodeRequest): Promise<GitCommitOutput>;
  branches(signal?: AbortSignal): Promise<GitBranchListOutput>;
  createBranch(body: CreateCodeBranchRequest): Promise<GitBranchOutput>;
  switchBranch(body: SwitchCodeBranchRequest): Promise<GitBranchOutput>;
  openTerminal(size: { readonly cols: number; readonly rows: number }): Promise<WorkspaceTerminal>;
  runTests(filter?: string): Promise<WorkspaceTestRun>;
  readonly language: WorkspaceLanguage | null;
  /** Files changed outside the editor (the agent, a terminal, a checkout): refetch what shows them. */
  onFilesChanged(listener: (paths: readonly string[]) => void): () => void;
  /** Live output of an agent's command part (its `streamId`); server-hosted sessions only. */
  commandOutput(streamId: string): OutputSource | null;
  /** Sends one message to an agent session and streams the reply (tools run where this backend runs them). */
  startTurn(
    sessionId: string,
    request: SendCodeMessageRequest,
    onEvent: (event: StreamLifecycleEvent) => void,
  ): WorkspaceAgentTurn;
  /** The local host's prompts (local mode); null on the server, whose prompts are parts of the reply. */
  readonly hostPermissions: WorkspaceHostPermissions | null;
  /**
   * Restores a checkpoint the agent took on this backend's host (local mode: `checkpoint.restore` on the folder);
   * null on the server, where a restore is the session's `restoreCodeCheckpoint` (`actOnCodePart`).
   */
  readonly restoreCheckpoint:
    | ((checkpointId: string) => Promise<{ readonly restored: readonly string[]; readonly deleted: readonly string[] }>)
    | null;
  /** Ends every terminal and test run this backend opened, and the local host. Idempotent. */
  dispose(): Promise<void>;
}

/** Keeps the tail of a growing text (scrollback, logs) under `limit` characters. */
export function appendCapped(text: string, data: string, limit = 200_000): string {
  const next = text + data;
  return next.length > limit ? next.slice(next.length - limit) : next;
}

/** A fan-out of text chunks (an OutputSource with a writer). */
export function outputChannel(): OutputSource & { readonly write: (data: string) => void; readonly clear: () => void } {
  const listeners = new Set<(data: string) => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    write(data) {
      for (const listener of listeners) listener(data);
    },
    clear() {
      listeners.clear();
    },
  };
}

/**
 * A position in a channel's log: where the last event the client has applied ENDS (strictly increasing per channel).
 * A terminal counts characters (UTF-16 code units since it opened), so resuming from it never repeats or skips one.
 * The kit's implementation over a host's connection: ../transport/realtime.ts.
 */
export type RealtimeOffset = number;

/** One event on a channel, with its offset (strictly increasing per channel). */
export interface RealtimeEvent<T = unknown> {
  readonly channel: string;
  readonly offset: RealtimeOffset;
  readonly payload: T;
}

/** The connection as the kit shows it: reconnecting is a normal state, not an error. */
export type RealtimeState = 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface RealtimeHandlers<T, E = unknown> {
  /** Each event once, in offset order, after `fromOffset` (a resume never repeats or skips one). */
  event(event: RealtimeEvent<T>): void;
  /**
   * The server can no longer replay from the requested offset (its log moved on): the consumer reloads its state
   * from a snapshot, then continues from `offset`.
   */
  reset?(offset: RealtimeOffset): void;
  state?(state: RealtimeState): void;
  /** The channel ended (a terminal's shell exited) after every event before it: nothing follows. */
  end?(detail: E): void;
  /** The channel does not exist (any more, or never for this person): nothing follows. */
  gone?(): void;
}

/** A terminal channel's events: its output in order (`data`), and its end (`exitCode`). */
export interface TextChunk {
  readonly data: string;
}
export interface TextEnd {
  readonly exitCode: number | null;
}

export interface RealtimeTransport {
  /**
   * Events on `channel` after `fromOffset` (null: from now). Returns the unsubscribe. On a reconnect the transport
   * resubscribes from the last offset it delivered, so the handler sees every event exactly once.
   */
  subscribe<T = unknown, E = unknown>(
    channel: string,
    fromOffset: RealtimeOffset | null,
    handlers: RealtimeHandlers<T, E>,
  ): () => void;
  /** Sends one action (terminal input, a resize, an approval). Resolves when the server has accepted it. */
  send<A = unknown>(action: RealtimeAction<A>): Promise<void>;
}

export interface RealtimeAction<A = unknown> {
  readonly channel: string;
  readonly type: string;
  readonly payload: A;
  /** Idempotency key: a resend after a reconnect is applied once. */
  readonly id: string;
}
