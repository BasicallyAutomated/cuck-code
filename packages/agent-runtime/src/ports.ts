/**
 * The ports: everything the runtime needs from its host, and nothing else. The runtime imports no server, no app and
 * no desktop code (the boundary test, A2.34, holds that); a host implements each port once per profile:
 *
 * | Port               | The old hosted build (the hub)                                   | Local mode (the CLI, the desktop app)            |
 * | ------------------ | ------------------------------------------------------- | ------------------------------------------------ |
 * | `ModelPort`        | `billedStream` (A1c.4): pooled accounts, the ledger     | the gateway over the local vault's one key       |
 * | `ToolHostPort`     | the sandbox's tool host, or a worker's over its channel | the in-process or Rust tool host                 |
 * | `SessionStorePort` | the server's sessions tables                            | the local store                                  |
 * | `MemoryPort`       | `@cuckcode/memory` over the old hosted database                        | `@cuckcode/memory` over SQLite                   |
 * | `ReviewerPort`     | a cheaper model through `billedStream`                  | the same, on the local key                       |
 * | `LedgerPort`       | the cost ledger (non-model costs)                       | a local ledger row (account `local`)             |
 * | `PlacementPort`    | the hub's admission queue (A1.10), then A3.10's         | this machine only                                |
 * | `GitPort`          | `CuckGitService` (A2.20)                                | the same service, in process                     |
 * | `CheckpointPort`   | the tool host's `checkpoint.*` (refs/cuck/checkpoints)  | the same                                         |
 * | `Clock`            | the system clock                                        | the system clock; tests pass a fake              |
 *
 * W3 adds four optional ports (lane cc27, ./contract/): `QueuePort` (the durable queue, cc28), `HookPort` (hooks, cc45),
 * `ExternalEnginePort` (outside engines, cc42) and `RecordedToolResultPort` (replays, cc46).
 *
 * docs/architecture/agent-runtime.md says who implements which. One owner for the wave (the A2 contract lane).
 */
import type { ApprovalMemory } from './gate/approval-memory.ts';
import type { MemoryCaller, MemoryTool } from '@cuckcode/memory';
import type { HopRecord, Tier, TierRequest } from '@cuckcode/model-routing';
import type {
  CallEvent,
  HostHello,
  PermissionDecision,
  PermissionMode,
  PermissionRequest,
  ToolInput,
  ToolName,
  ToolResult,
} from '@cuckcode/tool-host/protocol';
import type { ExternalEnginePort, HookPort, QueuePort, RecordedToolResultPort } from './contract/index.ts';
import type { SchedulePort } from './tools/schedule/index.ts';
import type {
  ActionRequest,
  AgentSession,
  LedgerContext,
  Mode,
  ModelStopReason,
  TurnFailureCode,
  ProfileName,
  SessionStatus,
  SubagentSpec,
  Tripwire,
  Turn,
} from './types.ts';

// ── model ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** A JSON Schema object (what the model sees of a tool's input). */
export type JsonSchema = Readonly<Record<string, unknown>>;

export type ModelContent =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'image'; readonly mediaType: string; readonly data: string }
  | { readonly type: 'tool_use'; readonly id: string; readonly name: string; readonly input: unknown }
  | {
      readonly type: 'tool_result';
      readonly toolUseId: string;
      /** Tool output is untrusted text: the host's ModelPort wraps it as such before it reaches a vendor. */
      readonly content: string;
      readonly isError: boolean;
    };

export interface ModelMessage {
  readonly role: 'user' | 'assistant';
  readonly content: readonly ModelContent[];
}

export interface ModelToolSpec {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonSchema;
}

export interface ModelRequest {
  /** What the call is billed under (the server's `billedStream` records it; the local port writes a local row). */
  readonly ledger: LedgerContext;
  /** A tier the caller asks for (A2.32); null lets the router pick. */
  readonly tier: TierRequest | null;
  /** A model the person picked for this session, or null. */
  readonly modelId: string | null;
  readonly system: string;
  readonly messages: readonly ModelMessage[];
  readonly tools: readonly ModelToolSpec[];
  /** A cap on this call's answer (the reviewer's one verdict object); absent: the port's own default. */
  readonly maxOutputTokens?: number;
  /**
   * The call must call this tool (the loop breaker's one held step, ./loop/loop-breaker.ts); `tools` then holds it
   * alone. Sent only to a port that says it can force a tool (`ModelPort.toolChoice`).
   */
  readonly toolChoice?: { readonly tool: string };
  readonly signal: AbortSignal;
}

export interface ModelUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
}

export type ModelEvent =
  | { readonly type: 'text.delta'; readonly text: string }
  | {
      readonly type: 'thinking.delta';
      readonly text: string;
      /**
       * The text is a note that the model is not answering yet (a local model starting, or busy), not its reasoning;
       * `model-ready` (no text): the wait is over, the model reads the prompt now.
       */
      readonly waiting?: 'model-starting' | 'model-busy' | 'model-ready';
      /** Where the model is being loaded ("qwen4-35b-a3b on node7 (RTX 5090)"), when the server says. */
      readonly detail?: string;
    }
  /**
   * A tool call while the model is still writing it: its arguments so far (raw JSON text, cut anywhere). Optional for a
   * port (the call's `tool_use` is what runs); a host shows "Writing <path>…" from it while a long write streams.
   */
  | {
      readonly type: 'tool_use.delta';
      readonly index: number;
      readonly id: string;
      readonly name: string;
      readonly input: string;
    }
  | { readonly type: 'tool_use'; readonly id: string; readonly name: string; readonly input: unknown }
  | {
      readonly type: 'done';
      readonly stopReason: ModelStopReason;
      readonly modelId: string;
      readonly tier: Tier | null;
      readonly usage: ModelUsage;
      /** The chain hops this call took (rollover, escalation): what `verify-model-tiers` reads. */
      readonly hops: readonly HopRecord[];
      /**
       * The call could not run and the port says why (its words are the step's text): the turn ends `failed` with
       * this message and code, keeping the steps before it. Set with `stopReason: 'error'`.
       */
      readonly failure?: { readonly code: TurnFailureCode; readonly message: string };
    };

/** One model call, streamed. The stream ends with exactly one `done` (a vendor failure throws instead). */
export interface ModelPort {
  stream(request: ModelRequest): AsyncIterable<ModelEvent>;
  /**
   * The port can hold a call to one tool (`ModelRequest.toolChoice`: the vendor's tool choice, or the tool offered
   * alone). Absent: it cannot, and a loop the breaker would hold ends the turn instead.
   */
  readonly toolChoice?: boolean;
}

// ── tool host ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The tool-host protocol (1.2), in process or over the wire or a worker's channel. The runtime answers the host's
 * permission requests (`onPermissionRequest`): in `auto` through the reviewer first, else the person.
 */
export interface ToolHostPort {
  hello(): Promise<Omit<HostHello, 'type'>>;
  call<T extends ToolName>(
    call: { readonly tool: T; readonly input: ToolInput<T> },
    options: { readonly signal: AbortSignal; readonly onEvent?: (event: CallEvent) => void },
  ): Promise<ToolResult<T>>;
  setMode(mode: PermissionMode): Promise<void>;
  /** Installs who answers the host's `permission.request`s; returns the uninstall. One handler at a time. */
  onPermissionRequest(
    handler: (request: PermissionRequest, signal: AbortSignal) => Promise<PermissionDecision>,
  ): () => void;
}

// ── sessions ──────────────────────────────────────────────────────────────────────────────────────────────────

export interface SessionDraft {
  readonly projectId: string;
  readonly profile: ProfileName;
  readonly mode: Mode;
  readonly title: string;
  readonly parentId: string | null;
  readonly subagent: SubagentSpec | null;
}

export interface SessionPatch {
  readonly mode?: Mode;
  readonly title?: string;
  readonly status?: SessionStatus;
}

/**
 * Sessions, their turns and the project's tripwires. A turn is saved whole and replaced as it changes. The store
 * assigns a new session's id and its ledger context (`ledgerFor` in ./runtime.ts).
 */
export interface SessionStorePort {
  createSession(draft: SessionDraft): Promise<AgentSession>;
  getSession(sessionId: string): Promise<AgentSession | null>;
  updateSession(sessionId: string, patch: SessionPatch): Promise<AgentSession>;
  /** Oldest first, at most `limit`, the newest ones. */
  listTurns(sessionId: string, options: { readonly limit: number }): Promise<readonly Turn[]>;
  saveTurn(turn: Turn): Promise<void>;
  listTripwires(projectId: string): Promise<readonly Tripwire[]>;
}

// ── memory ────────────────────────────────────────────────────────────────────────────────────────────────────

/** `@cuckcode/memory` 0.1.0's tool shape, unchanged: the runtime wraps these four tools for its catalogue. */
export interface MemoryPort {
  readonly tools: readonly MemoryTool[];
  /** Who is calling, for the memory engine's visibility (a subagent recalls as its session's person). */
  callerFor(session: AgentSession): MemoryCaller;
  /** The fixed memory block a session's system prompt starts with, or null. */
  fixedBlock(session: AgentSession, signal: AbortSignal): Promise<string | null>;
}

// ── reviewer ──────────────────────────────────────────────────────────────────────────────────────────────────

export interface ReviewRequest {
  readonly session: AgentSession;
  /** The person's LATEST message (their words): often only "continue". The session's goal is `context.goal`. */
  readonly task: string;
  /** The last few actions, one line each. Tool output in them is untrusted: the port wraps it before the model. */
  readonly recent: readonly string[];
  readonly action: ActionRequest;
  readonly ledger: LedgerContext;
  /**
   * The machine the action runs on (its id from `list_machines`), or null/absent for the session's own machine. Read
   * with `context.machines` (is it the person's own, at Full?) by the screens and shown to the model.
   */
  readonly machineId?: string | null;
  /**
   * The session around the action (2026-11-25: judged against "continue" alone, with no earlier actions and the
   * person's own machines read as strangers, the reviewer escalated `sleep 20; echo waited`). Absent: the reviewer
   * loads it itself when its host gave it a loader (./gate/review-context.ts), or judges without it.
   */
  readonly context?: ReviewContext;
}

/** How hard Auto's reviewer is (Settings › Personalization): `relaxed` is the default. */
export type ReviewerStrictness = 'relaxed' | 'balanced' | 'strict';

/** One earlier action of the session, short: its tool, its target and how it ended. */
export interface ReviewActionLine {
  readonly tool: string;
  /** The command, the path, the URL: cut short (never a file's contents). */
  readonly target: string;
  /** `ok`, `failed`, `refused` or `declined` (the person said no). */
  readonly outcome: string;
}

/** A machine the session's person may use, as the reviewer sees it. */
export interface ReviewMachine {
  readonly machineId: string;
  readonly name: string;
  readonly hostname: string | null;
  readonly addresses: readonly string[];
  readonly level: 'none' | 'sandbox' | 'direct' | 'full';
  /** The person paired it themselves: it is theirs. */
  readonly mine: boolean;
}

export interface ReviewContext {
  /** The session's goal: its first person message (bounded), or null when none is known. */
  readonly goal: string | null;
  /** The session's title and its focus (a folder or area of the project), when it has them. */
  readonly title: string | null;
  readonly focus: string | null;
  /** The person's last few messages, oldest first (bounded; the latest is also `task`). */
  readonly personMessages: readonly string[];
  /** The agent's last actions in this session (earlier turns included), oldest first. */
  readonly actions: readonly ReviewActionLine[];
  /** The person's own machines and the ones shared with them. */
  readonly machines: readonly ReviewMachine[];
  /** The project's folder on the session's machine, or null. */
  readonly projectFolder: string | null;
  /** The person's strictness setting (absent: relaxed). */
  readonly strictness?: ReviewerStrictness;
  /**
   * True when the session's own commands run in a sandbox where only the project folder is writable (2026-11-26):
   * a recursive delete there cannot reach beyond the project, so it goes to the reviewer model, not always to the
   * person. Absent or false: not known to be confined.
   */
  readonly confined?: boolean;
}

/** `allow` lets the action run; `escalate` turns it into the person's permission prompt, with the reason on the card. */
export type ReviewVerdict =
  | { readonly verdict: 'allow'; readonly confidence?: number }
  | { readonly verdict: 'escalate'; readonly reason: string; readonly confidence?: number };

/**
 * `auto` mode's reviewer (§ Permission modes › The reviewer): a cheaper model with no tools. The runtime's gate calls
 * it before each non-read action and FAILS CLOSED: a timeout, a throw or anything but `allow` escalates.
 */
export interface ReviewerPort {
  review(request: ReviewRequest, signal: AbortSignal): Promise<ReviewVerdict>;
}

// ── ledger ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface LedgerEntry {
  readonly context: LedgerContext;
  readonly what: 'model' | 'reviewer' | 'tool' | 'machine';
  readonly modelId: string | null;
  /** `local` in local mode. */
  readonly accountId: string | null;
  readonly usage: ModelUsage | null;
  readonly costUsd: number | null;
  readonly hops: readonly HopRecord[];
  readonly at: number;
}

/** Costs the model port does not record itself (the local profile's model calls, machine time). */
export interface LedgerPort {
  record(entry: LedgerEntry): Promise<void>;
}

// ── placement ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface PlacementRequest {
  readonly kind: 'test' | 'job' | 'subagent';
  readonly ledger: LedgerContext;
  readonly resources: { readonly memoryBytes: number; readonly cpus: number; readonly gpu: boolean };
  /** A machine the caller wants, or null for the scheduler's choice. */
  readonly machineId: string | null;
  readonly label: string;
}

export type PlacementState =
  | { readonly state: 'queued'; readonly position: number }
  | { readonly state: 'placed'; readonly machineId: string }
  | { readonly state: 'refused'; readonly reason: string }
  | { readonly state: 'released' };

export interface PlacementTicket {
  readonly ticketId: string;
  readonly status: PlacementState;
}

/** Where work runs: the hub's admission queue today (A1.10), the multi-machine scheduler from A3.10 on. */
export interface PlacementPort {
  place(request: PlacementRequest, signal: AbortSignal): Promise<PlacementTicket>;
  status(ticketId: string): Promise<PlacementTicket>;
  release(ticketId: string): Promise<void>;
}

// ── git ───────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Worktree {
  readonly path: string;
  readonly branch: string;
  readonly head: string;
}

/**
 * Git as a service (§ Worktrees, git and agents): `CuckGitService` implements it (A2.20) and is the single sink for
 * every git write; subagents get their own worktree through it, and commits carry provenance trailers (A2.30).
 */
export interface GitPort {
  addWorktree(request: {
    readonly branch: string;
    readonly base: string;
    readonly ledger: LedgerContext;
  }): Promise<Worktree>;
  removeWorktree(path: string, options: { readonly force: boolean }): Promise<void>;
  listWorktrees(): Promise<readonly Worktree[]>;
  commit(request: {
    readonly worktree: string;
    readonly message: string;
    /** Only these paths (root-relative); null = everything staged by the service's own rules. */
    readonly paths: readonly string[] | null;
    /** Provenance trailers (`Cuck-Session: …`, `Cuck-Model: …`), added by the service in a fixed order. */
    readonly trailers: Readonly<Record<string, string>>;
  }): Promise<{ readonly sha: string }>;
  aheadBehind(branch: string, base: string): Promise<{ readonly ahead: number; readonly behind: number }>;
}

// ── checkpoints ───────────────────────────────────────────────────────────────────────────────────────────────

export interface CheckpointRef {
  readonly checkpointId: string;
  readonly sessionId: string;
  readonly label: string;
  readonly files: readonly string[];
  readonly createdAt: number;
}

/**
 * Checkpoints for rewind and per-hunk undo. ONE implementation: the tool host's `checkpoint.create/restore/list`,
 * stored as hidden refs `refs/cuck/checkpoints/<session>/<n>` (A2.20); there is no second checkpoint store.
 */
export interface CheckpointPort {
  create(request: {
    readonly sessionId: string;
    readonly label: string;
    readonly paths: readonly string[] | null;
  }): Promise<CheckpointRef>;
  restore(checkpointId: string): Promise<{ readonly restored: readonly string[]; readonly deleted: readonly string[] }>;
  list(sessionId: string): Promise<readonly CheckpointRef[]>;
}

// ── clock ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Clock {
  now(): number;
  /** Resolves after `ms`, or rejects with the signal's reason when it aborts first. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}

// ── all of them ───────────────────────────────────────────────────────────────────────────────────────────────

/** What `createRuntime` takes. `memory`, `reviewer`, `placement`, `git` and `checkpoints` are optional per host. */
export interface RuntimePorts {
  readonly model: ModelPort;
  readonly toolHost: ToolHostPort | null;
  readonly sessions: SessionStorePort;
  readonly memory: MemoryPort | null;
  /** Without one, `auto` escalates every action (fails closed). */
  readonly reviewer: ReviewerPort | null;
  /**
   * What each session already allowed (../gate/approval-memory.ts › SESSION_APPROVALS in a host): the person's "Allow
   * this kind for the rest of the session" and the reviewer's earlier allows, by the action's shape. Absent: none.
   */
  readonly approvals?: ApprovalMemory | null;
  readonly ledger: LedgerPort | null;
  readonly placement: PlacementPort | null;
  readonly git: GitPort | null;
  readonly checkpoints: CheckpointPort | null;
  readonly clock: Clock;
  /** A unique id (sessions, turns): the host's own generator. */
  readonly newId: () => string;
  /**
   * Optional (credentials, 2026-11-24): called once per tool call, after it ran, for a function that removes
   * every one of the person's stored credential values (every encoding) from a text, or null when there is none.
   * Every tool result and failure message passes through it at the loop's result boundary, so a value a web page,
   * an ssh answer, an MCP server or an http response carried never reaches the model, whichever tool returned it.
   */
  readonly scrubResult?: (() => Promise<((text: string) => string) | null>) | undefined;
  /** W3, optional: the durable queue (A2b.1), the project's hooks (A5.2), outside engines (A4e), replays (A5.13). */
  readonly queue?: QueuePort | null;
  readonly hooks?: HookPort | null;
  readonly engines?: readonly ExternalEnginePort[];
  readonly recorded?: RecordedToolResultPort | null;
  /**
   * The host's scheduled runs (A5.5): with one, the runtime offers `schedule_create`, `schedule_list` and
   * `schedule_cancel` (./tools/schedule); without one, none of them.
   */
  readonly schedules?: SchedulePort | null;
}

/** The W3 ports (their records and helpers are exported from the package root, ./contract/index.ts). */
export type { ExternalEnginePort, HookPort, QueuePort, RecordedToolResultPort } from './contract/index.ts';
