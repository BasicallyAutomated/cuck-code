/**
 * The agent and tools API (the Agents tab, src/features/agents, and the chat's agent controls): background agent
 * runs, custom assistants (presets), the prompt library, memory, custom instructions (personalization), connectors
 * (MCP servers) and the tool registry, per-conversation context, spaces (files and instructions shared by a set of
 * conversations), knowledge bases and the import of exported conversations.
 *
 * Shared, not the tab's alone: the chat calls `getConversationContext` / `updateConversationContext`, `listPrompts`
 * and `listAssistants`, so `pnpm feature:remove agents` keeps this API while chat calls it (like the documents API
 * the chat canvas uses). The backend owns everything behind it (talking to MCP servers, running agents, indexing
 * documents, remembering): docs/recipes/connect-agent-backends.md is its checklist.
 *
 * Secrets never cross this contract: a connector that needs an API key or OAuth answers an authorization URL the app
 * opens in the browser (`authorizeConnector`); the key or token is entered on the backend's own page and kept there.
 * Text fields are data (server text or the user's own words), rendered as-is.
 */
import type { ApiErrorBody } from './errors.ts';
import type { CursorPage, Id, IsoTimestamp, PageQuery } from './common.ts';
import type { ConversationSummary } from './conversations.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type { Attachment } from './uploads.ts';
import type { KnowledgeIndexState, KnowledgeIndexStatus } from './knowledge-index.ts';
import type {
  PermissionMode,
  SubagentSummary,
  SubagentWorker,
  TestSummary,
  WorkerSpendSummary,
} from './agent-parts.ts';
import type { CheckPreset, CheckRiskLevel, PlannedCheckView } from './check-budget.ts';
import type { EnforcementReport, SysPlatform, SysStatsOutput } from '../../../packages/tool-host/src/protocol/index.ts';

/** What a DELETE of one thing answers: its id. */
export interface DeletedRecord {
  readonly id: Id;
}

// ── Background agent runs ───────────────────────────────────────────────────────────────────────────

/** Where a run is: waiting for a worker, working, or finished one way or another. */
export type AgentRunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export type AgentRunStepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped';

/** One step of a run's plan ("Search the web", "Read 12 sources", "Write the report"). Server text. */
export interface AgentRunStep {
  readonly id: Id;
  readonly title: string;
  readonly status: AgentRunStepStatus;
  readonly startedAt: IsoTimestamp | null;
  readonly finishedAt: IsoTimestamp | null;
}

/** What a finished run produced: a short summary, and the conversation that holds the full result. */
export interface AgentRunResult {
  readonly summary: string;
  /** The conversation the run wrote its report into (open it in the chat). */
  readonly conversationId: Id;
}

/**
 * A long task the agent works on in the background (research, a report, a batch of edits). It keeps going while
 * the user is elsewhere; when it ends, the server adds a notification (`notification.created`, linking the result
 * conversation) to the notification center.
 */
export interface AgentRun {
  readonly id: Id;
  /** A short name (the server derives one from the prompt when none was given). */
  readonly title: string;
  /** What the user asked for. */
  readonly prompt: string;
  readonly status: AgentRunStatus;
  /** 0–1: how far through its steps it is (1 once finished). */
  readonly progress: number;
  readonly steps: readonly AgentRunStep[];
  /** The assistant (preset) it runs as, or null for the default one. */
  readonly assistantId: Id | null;
  readonly createdAt: IsoTimestamp;
  readonly startedAt: IsoTimestamp | null;
  readonly finishedAt: IsoTimestamp | null;
  /** Present once `succeeded`. */
  readonly result: AgentRunResult | null;
  /** Present once `failed`: why (the app shows the code's catalog text). */
  readonly error: ApiErrorBody | null;
  /** The team task it works on when a task was delegated to an agent (projects.ts › TaskDelegation), else null. */
  readonly taskId: Id | null;
}

/** `GET /v1/agent-runs`: the user's runs, newest first (the most recent 50; older ones are not listed). */
export interface AgentRunList {
  readonly runs: readonly AgentRun[];
}

/** `POST /v1/agent-runs`: start one. */
export interface StartAgentRunRequest {
  /** What to do (trimmed, non-empty). */
  readonly prompt: string;
  /** A short name; the server derives one when absent. */
  readonly title?: string;
  /** Run as this assistant (its instructions, tools and knowledge). */
  readonly assistantId?: Id;
}

// ── Custom assistants (presets) ─────────────────────────────────────────────────────────────────────

/**
 * A custom assistant: instructions, the tools it may use, the knowledge it draws on and its default model. A
 * conversation started with it (`CreateConversationRequest.assistantId`) answers that way.
 */
export interface Assistant {
  readonly id: Id;
  readonly name: string;
  /** One line on what it is for. */
  readonly description: string;
  /** What it is told before every conversation (the user's words). */
  readonly instructions: string;
  /** The model it answers with (`ModelInfo.id`), or null for the server's default. */
  readonly modelId: Id | null;
  /** Tools it may use (`ToolInfo.id`). */
  readonly toolIds: readonly Id[];
  /** Knowledge bases it searches (`KnowledgeBase.id`). */
  readonly knowledgeBaseIds: readonly Id[];
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
}

export interface AssistantList {
  readonly assistants: readonly Assistant[];
}

/** `POST /v1/assistants` body; `PATCH` takes any subset (`AssistantPatch`). */
export interface AssistantInput {
  readonly name: string;
  readonly description: string;
  readonly instructions: string;
  readonly modelId: Id | null;
  readonly toolIds: readonly Id[];
  readonly knowledgeBaseIds: readonly Id[];
}

export type AssistantPatch = Partial<AssistantInput>;

// ── Prompt library ──────────────────────────────────────────────────────────────────────────────────

/** `private`: only the user sees it. `shared`: anyone with its link can copy it (`shareUrl`). */
export type PromptVisibility = 'private' | 'shared';

/** A saved prompt: a title and the text it inserts into the composer ("/" in the composer lists them). */
export interface SavedPrompt {
  readonly id: Id;
  readonly title: string;
  readonly body: string;
  readonly visibility: PromptVisibility;
  /** The link that opens it for others, while it is shared; null when private. */
  readonly shareUrl: string | null;
  readonly updatedAt: IsoTimestamp;
}

export interface PromptList {
  readonly prompts: readonly SavedPrompt[];
}

/** `GET /v1/prompts` query: optionally only those whose title or text matches `q`. */
export interface PromptListQuery {
  readonly q?: string;
}

export interface PromptInput {
  readonly title: string;
  readonly body: string;
  readonly visibility: PromptVisibility;
}

export type PromptPatch = Partial<PromptInput>;

// ── Memory and custom instructions ──────────────────────────────────────────────────────────────────

/** One thing the assistant remembers about the user, in its own words ("Prefers metric units"). */
export interface MemoryItem {
  readonly id: Id;
  readonly text: string;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
  /** The conversation it was learned in, when it still exists. */
  readonly sourceConversationId: Id | null;
}

export interface MemoryList {
  readonly memories: readonly MemoryItem[];
}

export interface MemoryPatch {
  readonly text: string;
}

/** `DELETE /v1/memories`: everything forgotten. */
export interface ClearMemoriesResult {
  readonly deletedCount: number;
}

/**
 * Custom instructions and the memory switch (Settings → Personalization), applied to every conversation unless a
 * conversation turns memory off (`ConversationContext.useMemory`) or is temporary.
 */
export interface Personalization {
  /** What the assistant should know about the user. */
  readonly aboutYou: string;
  /** How it should answer (tone, length, format). */
  readonly responseStyle: string;
  /** Remember things across conversations, and use what it remembers. */
  readonly useMemory: boolean;
  /**
   * The person's own extra rules for Auto mode's reviewer (at most 2,000 characters): added after its fixed rules,
   * labelled as theirs; they never remove a fixed rule, and the reviewer's screens still run first.
   */
  readonly reviewerRules: string;
  /**
   * How strict Auto mode's reviewer is: `relaxed` (the default) allows ordinary work, the person's own machines
   * included, and escalates only a concrete risk; `balanced` and `strict` escalate more.
   */
  readonly reviewerStrictness: ReviewerStrictness;
  readonly updatedAt: IsoTimestamp;
}

/** Auto mode's reviewer strictness (Settings › Personalization). */
export type ReviewerStrictness = 'relaxed' | 'balanced' | 'strict';
export const REVIEWER_STRICTNESS: readonly ReviewerStrictness[] = ['relaxed', 'balanced', 'strict'];

export type PersonalizationPatch = Partial<
  Pick<Personalization, 'aboutYou' | 'responseStyle' | 'useMemory' | 'reviewerRules' | 'reviewerStrictness'>
>;

// ── Connectors (MCP servers) and the tool registry ──────────────────────────────────────────────────

/**
 * How the backend signs in to a connector: `none` (a public server), `oauth` (the server's OAuth flow) or
 * `api_key` (a key the user enters on the backend's own page). Either way the secret stays on the backend.
 */
export type ConnectorAuthMethod = 'none' | 'oauth' | 'api_key';

/**
 * `connected`: its tools are listed and usable. `needs_auth`: waiting for the user to authorize it
 * (`authorizeConnector`). `error`: the backend cannot reach it or it misbehaved (`lastError`). `disabled`: turned
 * off by the user (`enabled: false`).
 */
export type ConnectorStatus = 'connected' | 'needs_auth' | 'error' | 'disabled';

/** A remote MCP server the backend talks to on the user's behalf. */
export interface Connector {
  readonly id: Id;
  readonly name: string;
  /** The server's MCP endpoint (Streamable HTTP), as the user entered it. */
  readonly url: string;
  readonly authMethod: ConnectorAuthMethod;
  readonly status: ConnectorStatus;
  readonly enabled: boolean;
  /** How many tools it offers (once connected). */
  readonly toolCount: number;
  /** Why it is in `error`. */
  readonly lastError: ApiErrorBody | null;
  readonly createdAt: IsoTimestamp;
}

export interface ConnectorList {
  readonly connectors: readonly Connector[];
}

/** A connector with its tools (`GET /v1/connectors/:connectorId`). */
export interface ConnectorDetails extends Connector {
  readonly tools: readonly ToolInfo[];
}

/** `POST /v1/connectors`: add a server. With `oauth` or `api_key` it starts in `needs_auth`. */
export interface CreateConnectorRequest {
  readonly name: string;
  /** An absolute https URL. */
  readonly url: string;
  readonly authMethod: ConnectorAuthMethod;
}

export interface ConnectorPatch {
  readonly name?: string;
  readonly enabled?: boolean;
}

/** `POST /v1/connectors/:connectorId/authorize`: the page that signs the backend in (opened in the browser). */
export interface ConnectorAuthorization {
  readonly authorizationUrl: string;
  readonly expiresAt: IsoTimestamp;
}

/**
 * Whether the assistant may use a tool: `allow` (without asking), `ask` (the user approves each call in the
 * conversation) or `deny` (never).
 */
export type ToolPermission = 'allow' | 'ask' | 'deny';

/** Where a tool comes from: built into the backend, or offered by a connector. */
export type ToolSource =
  | { readonly kind: 'builtin' }
  | { readonly kind: 'connector'; readonly connectorId: Id; readonly connectorName: string };

/** One tool the assistant can call. `name` is the tool's machine name; `title` and `description` are server text. */
export interface ToolInfo {
  readonly id: Id;
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly source: ToolSource;
  readonly permission: ToolPermission;
  /** The tool only reads (the server's annotation): a hint for choosing a permission. */
  readonly readOnly: boolean;
}

export interface ToolList {
  readonly tools: readonly ToolInfo[];
}

export interface SetToolPermissionRequest {
  readonly permission: ToolPermission;
}

// ── Per-conversation context ────────────────────────────────────────────────────────────────────────

/** A connector or knowledge base as one conversation sees it: on or off there. */
export interface ContextSource {
  readonly id: Id;
  readonly name: string;
  readonly enabled: boolean;
  /** False: it cannot be used right now (a connector waiting for authorization, a knowledge base still indexing). */
  readonly available: boolean;
}

/**
 * What one conversation may use besides the model: memory, connectors and knowledge bases (the composer's tools
 * menu). New conversations start from the user's defaults (memory per Personalization, every connected connector,
 * no knowledge base, or the assistant's).
 */
export interface ConversationContext {
  readonly conversationId: Id;
  /** False: this conversation neither reads nor adds memories ("don't use memory"). */
  readonly useMemory: boolean;
  /** Memory is off for the whole account (Personalization): `useMemory` cannot turn it on here. */
  readonly memoryAvailable: boolean;
  readonly connectors: readonly ContextSource[];
  readonly knowledgeBases: readonly ContextSource[];
  /** The agent the chat's replies run as (absent: a backend whose chat has none). */
  readonly agent?: ConversationAgent;
}

/** One tool the chat's agent may call (its name, and what it does in the agent's own words). */
export interface AgentTool {
  readonly name: string;
  readonly description: string;
}

/**
 * The agent behind an assistant chat: the same agent as a Code session (its approval modes and prompts). A new chat's
 * agent has no project (`projectless`: no folder, no file, git or sandbox tools) until "Move into a project…"
 * (`moveProjectlessChat` on `sessionId`) gives it one. Its prompts are answered on their cards with
 * `actOnCodePart(sessionId, …)`, or on the Approvals page.
 */
export interface ConversationAgent {
  /**
   * The agent session the replies run in; null until the first reply starts it, or until `startConversationAgent`
   * starts it earlier (so the chat's harness can be picked before its first message).
   */
  readonly sessionId: Id | null;
  /** The approval mode it works in (Ask first by default); `permissionMode` in the patch switches it. */
  readonly permissionMode: PermissionMode;
  /** The modes this person may pick (lowest first): the ones within their ceiling. */
  readonly modes: readonly PermissionMode[];
  /** Every tool it may call (each asks first, or not, by the mode). */
  readonly tools: readonly AgentTool[];
  /**
   * True: the chat has no project (a new chat, before "Move into a project…"), so no folder and none of its tools.
   * False: its session is in a project. Absent: a backend that does not say.
   */
  readonly projectless?: boolean;
}

/** `PATCH /v1/conversations/:conversationId/context`: absent fields stay as they are; lists replace. */
export interface ConversationContextPatch {
  readonly useMemory?: boolean;
  readonly connectorIds?: readonly Id[];
  readonly knowledgeBaseIds?: readonly Id[];
  /** The agent's approval mode (refused above the person's ceiling). */
  readonly permissionMode?: PermissionMode;
}

/** `GET /v1/new-conversation-context`: for a chat with no conversation yet. */
export interface NewConversationContextQuery {
  /** The chat will be temporary (memory cannot be on in it). */
  readonly temporary?: boolean;
}

/**
 * What a chat not created yet would start with (the defaults `ConversationContext` describes), so its first message
 * can already use memory, connectors and knowledge bases: the composer holds the person's choices and applies them
 * (`updateConversationContext`) once the conversation exists, before the message is sent.
 */
export type NewConversationContext = Omit<ConversationContext, 'conversationId'>;

// ── Spaces (projects as context) ────────────────────────────────────────────────────────────────────

/**
 * A space: instructions and files shared by a set of conversations (every conversation created in it,
 * `CreateConversationRequest.spaceId`, gets them as context). Called "space" so it never clashes with the coding
 * workspace's projects.
 */
export interface Space {
  readonly id: Id;
  readonly name: string;
  readonly description: string;
  /** Told to the assistant in every conversation of the space (the user's words). */
  readonly instructions: string;
  readonly fileCount: number;
  readonly conversationCount: number;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
}

/** A file added to a space (an upload, `ApiClient.upload`, then `addSpaceFile`). */
export interface SpaceFile {
  readonly id: Id;
  readonly attachment: Attachment;
  readonly addedAt: IsoTimestamp;
}

export interface SpaceDetails extends Space {
  readonly files: readonly SpaceFile[];
}

export interface SpaceList {
  readonly spaces: readonly Space[];
}

export interface SpaceInput {
  readonly name: string;
  readonly description: string;
  readonly instructions: string;
}

export type SpacePatch = Partial<SpaceInput>;

/** `POST …/files` and `…/documents`: a finished upload to add. */
export interface AddUploadRequest {
  readonly attachmentId: Id;
}

// ── Knowledge bases ─────────────────────────────────────────────────────────────────────────────────

/** Indexing: `queued` → `indexing` (with `progress`) → `ready`, or `failed` (`error`). */
export type KnowledgeDocumentStatus = 'queued' | 'indexing' | 'ready' | 'failed';

/** A document in a knowledge base and how far its indexing got. */
export interface KnowledgeDocument {
  readonly id: Id;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly status: KnowledgeDocumentStatus;
  /** 0–1 while `indexing`; 1 once `ready`. */
  readonly progress: number;
  /** How many passages it was split into, once ready. */
  readonly chunkCount: number | null;
  readonly addedAt: IsoTimestamp;
  readonly error: ApiErrorBody | null;
}

/**
 * A project index in brief, as a knowledge base list shows it (the whole status is `KnowledgeIndexStatus`): the files
 * it holds now, and what the pass under way still has to read.
 */
export interface KnowledgeBaseIndexSummary {
  readonly status: KnowledgeIndexState;
  /** Files the index holds now (every one searchable by its words; by meaning too once its vectors exist). */
  readonly filesIndexed: number;
  /** Files the pass under way still has to read (0 when idle). */
  readonly filesPending: number;
  /** Files left out by a rule (binary, lockfile, vendored, symlink …): counted, never searched. */
  readonly filesSkipped: number;
}

/** Documents the assistant searches when the knowledge base is on (answers cite them as `citation` parts). */
export interface KnowledgeBase {
  readonly id: Id;
  readonly name: string;
  readonly description: string;
  /** Uploaded documents (a project's indexed files are counted in `index`, never as documents). */
  readonly documentCount: number;
  /** Documents ready to search. */
  readonly readyCount: number;
  /** The project index this base holds (a code project's files), when it holds one. */
  readonly index?: KnowledgeBaseIndexSummary;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
}

/**
 * Whether a base has anything a chat could search: an uploaded document ready, or a project index holding files. A
 * project's code base has no uploads (its files are in `index`), so counting documents alone would show it as
 * unavailable in the composer while its index answers.
 */
export function knowledgeBaseSearchable(base: Pick<KnowledgeBase, 'readyCount' | 'index'>): boolean {
  return base.readyCount > 0 || (base.index?.filesIndexed ?? 0) > 0;
}

export interface KnowledgeBaseDetails extends KnowledgeBase {
  /** Uploaded documents only: a project's indexed files are counted in `codeIndex`, never listed one by one. */
  readonly documents: readonly KnowledgeDocument[];
  /** The project index this base holds (a code project's files), when it holds one (./knowledge-index.ts). */
  readonly codeIndex?: KnowledgeIndexStatus;
}

export interface KnowledgeBaseList {
  readonly knowledgeBases: readonly KnowledgeBase[];
}

export interface KnowledgeBaseInput {
  readonly name: string;
  readonly description: string;
}

// ── Import of exported conversations ────────────────────────────────────────────────────────────────

/** Where an export came from (the app parses each format on the device, in a worker). */
export type ImportSource = 'chatgpt' | 'claude';

/** One message of an imported conversation (the active path, oldest first). */
export interface ImportedMessage {
  readonly role: 'user' | 'assistant';
  /** Markdown text. */
  readonly content: string;
  readonly createdAt: IsoTimestamp | null;
}

/** One conversation parsed from an export file. */
export interface ImportedConversation {
  /** The conversation's id in the export (the server skips one it already imported). */
  readonly sourceId: string;
  readonly title: string;
  readonly createdAt: IsoTimestamp | null;
  readonly messages: readonly ImportedMessage[];
}

/** `POST /v1/imports`: a batch of parsed conversations (the app sends large exports in several batches). */
export interface ImportConversationsRequest {
  readonly source: ImportSource;
  readonly conversations: readonly ImportedConversation[];
}

export interface ImportConversationsResult {
  readonly importedCount: number;
  /** Already imported before (same `sourceId`). */
  readonly skippedCount: number;
  /** The new conversations, in the batch's order. */
  readonly conversationIds: readonly Id[];
}

// ── The coding agent runtime (W2: A2.3, A2.6, A2.21, A2.22, A3.7, A3.8, A3.12) ──────────────────────────────────
//
// TYPES first, one shape for every lane's slice: the sessions lane serves sessions, the subagents lane subagents,
// the git lane lanes, the tests lane test jobs, the worker lane machines (it SENDS `MachineReport`), the resources
// lane reservations (it READS `ResourceReport`). Each lane adds its endpoints at the `@gen:client` / endpoint anchors
// with its server half; nothing below is served yet.

export type AgentSessionProfile = 'code' | 'chat';

export type AgentSessionStatus = 'idle' | 'running' | 'waiting' | 'parked' | 'closed';

export interface AgentSessionSummary {
  readonly id: Id;
  readonly projectId: Id;
  readonly profile: AgentSessionProfile;
  readonly title: string;
  readonly mode: PermissionMode;
  readonly status: AgentSessionStatus;
  /** The parent session (a subagent's), or null. */
  readonly parentId: Id | null;
  /** Spend so far in US dollars, subagents rolled up; null when unknown. */
  readonly costUsd: number | null;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
}

export type AgentSessionList = CursorPage<AgentSessionSummary>;

export interface CreateAgentSessionRequest {
  readonly projectId: Id;
  readonly profile: AgentSessionProfile;
  readonly title?: string;
  /** Lowered to the person's ceiling by the server. */
  readonly mode?: PermissionMode;
}

/** The supervisor's read on a running agent (§ Subagents you can see). */
export type SupervisorSignal = 'green' | 'amber' | 'red';

/**
 * The extra checks the check budget planned for a subagent's task (A2b.16, § Subagents you can see): its preset and
 * risk, which checks run and which are skipped (and what requires any it cannot skip), and the same in one plain line.
 */
export interface SubagentChecks {
  readonly preset: CheckPreset;
  readonly risk: CheckRiskLevel;
  readonly checks: readonly PlannedCheckView[];
  /** The plan in one plain line (logs, the AI tool); a card renders the parts through its copy. */
  readonly summary: string;
}

/** One subagent's crew card. */
export interface SubagentNode extends SubagentSummary {
  readonly sessionId: Id;
  /** The subagent that started it, or null when the session's own agent did (the tree). */
  readonly parentId: Id | null;
  /** The live one-line "doing now", written from its current tool call. */
  readonly doingNow: string | null;
  /** Its to-do list's progress ("3 of 5"), or null without one. */
  readonly progress: { readonly done: number; readonly total: number } | null;
  /** Its position in a machine's queue while `waiting_for_machine`. */
  readonly queuePosition: number | null;
  readonly machineId: Id | null;
  readonly costUsd: number | null;
  readonly startedAt: IsoTimestamp;
  readonly endedAt: IsoTimestamp | null;
  readonly supervisor: SupervisorSignal | null;
  /** Held at its next step by a person (a crew card's pause); resume lets it go on. */
  readonly paused: boolean;
  /** Its task's planned checks; null before they are planned (or with no check budget here). */
  readonly checks: SubagentChecks | null;
  /** Parent by request: its named model, rounds, escalation and tokens; null for a subagent the ladder routes. */
  readonly worker: SubagentWorker | null;
}

export interface SubagentList {
  readonly data: readonly SubagentNode[];
  /** How many may run at once in this session, or null for no cap. */
  readonly allowed: number | null;
  /** Parent by request: the workers' spend against the parent alone; null when the session named no worker. */
  readonly workerSpend: WorkerSpendSummary | null;
}

/**
 * Where a lane is: `active` (being worked), `testing` (a background run on its head), `waiting` (on a machine or a
 * person), `ready` (in the merge queue), `merging` (the queue is testing it on the integration head), `merged`,
 * `abandoned`.
 */
export type LaneStatus = 'active' | 'testing' | 'waiting' | 'ready' | 'merging' | 'merged' | 'abandoned';

/** Who works a lane: a session's agent, a subagent, or a person by hand. */
export interface LaneWorker {
  readonly kind: 'session' | 'subagent' | 'person';
  readonly id: Id;
  readonly name: string;
}

/** Another lane claiming some of the same paths (claims warn; they never block). */
export interface LaneOverlap {
  readonly laneId: Id;
  readonly title: string;
  readonly paths: readonly string[];
}

/** A line of work with its own worktree and path claims (§ Worktrees, git and agents › Lanes). */
export interface LaneSummary {
  readonly id: Id;
  readonly projectId: Id;
  readonly title: string;
  readonly branch: string;
  /** The branch it merges into (usually `main`). */
  readonly base: string;
  readonly mode: PermissionMode;
  /** The paths (globs) it expects to change. Another lane touching one is FLAGGED to both, never refused. */
  readonly claims: readonly string[];
  readonly status: LaneStatus;
  /** Commits ahead of and behind its base; null when git could not say (the tree is gone). */
  readonly ahead: number | null;
  readonly behind: number | null;
  readonly workers: readonly LaneWorker[];
  readonly sessionIds: readonly Id[];
  /** Its newest background test run's state, or null before any. */
  readonly testState: TestJobStatus | null;
  readonly overlaps: readonly LaneOverlap[];
  /** In the queue and nothing in the way (no overlap left unanswered, the last test green on its head). */
  readonly mergeReady: boolean;
  /** Where its tree lives: the hub, or a worker machine. */
  readonly machineId: Id | null;
  /**
   * A chat's own lane (`session/…`, server/features/sessions/own-lane.ts): it merges itself back when a turn of its
   * chat ends with committed work and a clean tree. False: it goes back only when someone marks it ready.
   */
  readonly mergesItself: boolean;
  /** Where its merge back stands (server/features/lanes/merge-back.ts). */
  readonly merge: LaneMerge;
  readonly updatedAt: IsoTimestamp;
}

/**
 * Where a lane's merge back stands: `working` (nobody asked yet), `ready` (queued), `checking` (its merge is being
 * gated), `waiting` (the project folder is busy: `reason` says why; it retries by itself), `conflict` (the base moved
 * under it: `files`; back with its session), `failed` (the gate said no: `reason`), `merged` (`commit`), `abandoned`.
 */
export type LaneMergeState =
  'working' | 'ready' | 'checking' | 'waiting' | 'conflict' | 'failed' | 'merged' | 'abandoned';
export const LANE_MERGE_STATES = [
  'working',
  'ready',
  'checking',
  'waiting',
  'conflict',
  'failed',
  'merged',
  'abandoned',
] as const satisfies readonly LaneMergeState[];

export interface LaneMerge {
  readonly state: LaneMergeState;
  /** Why it waits, or what the gate said (server text); null otherwise. */
  readonly reason: string | null;
  /** The files that conflict with its base (`conflict`), root-relative. */
  readonly files: readonly string[];
  /** Its base's commit after the merge (`merged`), or null. */
  readonly commit: string | null;
}

export type LaneList = CursorPage<LaneSummary>;

/**
 * What a paired machine says about itself (the worker lane SENDS it on connect and on change; A3.1, A3.7): who owns
 * it, what it is, which tool-host protocol it speaks with which tools, how firmly it can cap a job, and its numbers.
 */
export interface MachineReport {
  readonly machineId: Id;
  /** The person who paired it (standalone: the owner opts it in). */
  readonly ownerId: Id;
  readonly name: string;
  readonly os: SysPlatform;
  /** `x64`, `arm64`, … */
  readonly arch: string;
  readonly toolHostVersion: string;
  /** `major.minor` its tool host speaks. */
  readonly protocol: string;
  readonly capabilities: {
    /** The tool-host tools it runs (its `hello.tools`). */
    readonly tools: readonly string[];
    readonly sandboxes: boolean;
    readonly gpu: boolean;
  };
  /** Null until it has probed (read as `weak` for placement). */
  readonly enforcement: EnforcementReport | null;
  /** Its latest `sys.stats`, or null before the first. */
  readonly stats: SysStatsOutput | null;
  readonly connectedAt: IsoTimestamp | null;
  readonly lastSeenAt: IsoTimestamp;
}

export type MachineList = CursorPage<MachineReport>;

export interface ResourceAmount {
  readonly memoryBytes: number;
  readonly cpus: number;
  readonly gpus: number;
}

export type ReservationState = 'queued' | 'held' | 'released';

/** One request for a share of a machine (a session, a lane, a test job). */
export interface ReservationRequest {
  readonly id: Id;
  readonly label: string;
  readonly holder: { readonly kind: 'session' | 'lane' | 'test'; readonly id: Id };
  readonly machineId: Id | null;
  readonly amount: ResourceAmount;
  readonly state: ReservationState;
  /** In the queue: its place (1 = next). */
  readonly position: number | null;
  readonly since: IsoTimestamp;
}

/** How hard the fleet is pushed: the step the resource policy is on (§ Resource reservations › Pressure). */
export type PressureStep = 'normal' | 'tight' | 'shedding' | 'stopped';

/**
 * The fleet's resource picture (the resources lane READS it for the board and `get_fleet_resources`; A3.8–A3.12):
 * the hub's reservation, what runs, what waits, the pressure step, and each machine's use.
 */
export interface ResourceReport {
  /** What the hub may hand out in total. */
  readonly reservation: ResourceAmount;
  readonly running: readonly ReservationRequest[];
  readonly queue: readonly ReservationRequest[];
  readonly pressure: PressureStep;
  readonly machines: readonly {
    readonly machineId: Id;
    readonly used: ResourceAmount;
    readonly available: ResourceAmount;
    readonly enforcement: EnforcementReport | null;
  }[];
  readonly sampledAt: IsoTimestamp;
}

export type TestJobStatus = 'queued' | 'running' | 'passed' | 'failed' | 'error' | 'cancelled';

/** A background test run on a snapshot (A2.22; `run_tests` answers its id, `get_test_job` reads it). */
export interface TestJobSummary {
  readonly id: Id;
  readonly projectId: Id;
  readonly sessionId: Id | null;
  readonly laneId: Id | null;
  readonly command: string;
  /** The commit (or snapshot ref) it ran against. */
  readonly snapshot: string;
  readonly status: TestJobStatus;
  /** The tree moved on since the snapshot: the result is about older code. */
  readonly stale: boolean;
  /** Answered from the cache (same snapshot, same command). */
  readonly cached: boolean;
  readonly summary: TestSummary | null;
  readonly machineId: Id | null;
  readonly startedAt: IsoTimestamp | null;
  readonly finishedAt: IsoTimestamp | null;
}

export type TestJobList = CursorPage<TestJobSummary>;

/** Which line of a file to blame (A2.30). */
export interface CodeBlameQuery {
  readonly path: string;
  /** 1-based. */
  readonly line: number;
  /** A lane's tree (its id) instead of the project's own. */
  readonly laneId?: Id;
}

/** Who wrote one line: the commit, and when an agent did, the session whose transcript wrote it (A2.30). */
export interface CodeBlame {
  readonly path: string;
  readonly line: number;
  /** Null for a line not committed yet. */
  readonly commit: string | null;
  /** The `Cuck-Session` trailer: the session to open; null for a commit no agent made. */
  readonly sessionId: Id | null;
  readonly model: string | null;
  readonly reviewer: string | null;
  readonly laneId: Id | null;
  readonly coAuthors: readonly { readonly name: string; readonly email: string }[];
}

// @gen:types

export const agentsApi = defineApi({
  endpoints: {
    listAgentRuns: endpoint.get('/v1/agent-runs').returns<AgentRunList>(),
    getAgentRun: endpoint.get('/v1/agent-runs/:runId').returns<AgentRun>(),
    startAgentRun: endpoint.post('/v1/agent-runs').body<StartAgentRunRequest>().returns<AgentRun>(),
    cancelAgentRun: endpoint.post('/v1/agent-runs/:runId/cancel').returns<AgentRun>(),
    listAssistants: endpoint.get('/v1/assistants').returns<AssistantList>(),
    createAssistant: endpoint.post('/v1/assistants').body<AssistantInput>().returns<Assistant>(),
    updateAssistant: endpoint.patch('/v1/assistants/:assistantId').body<AssistantPatch>().returns<Assistant>(),
    deleteAssistant: endpoint.delete('/v1/assistants/:assistantId').returns<DeletedRecord>(),
    listPrompts: endpoint.get('/v1/prompts').query<PromptListQuery>().returns<PromptList>(),
    createPrompt: endpoint.post('/v1/prompts').body<PromptInput>().returns<SavedPrompt>(),
    updatePrompt: endpoint.patch('/v1/prompts/:promptId').body<PromptPatch>().returns<SavedPrompt>(),
    deletePrompt: endpoint.delete('/v1/prompts/:promptId').returns<DeletedRecord>(),
    listMemories: endpoint.get('/v1/memories').returns<MemoryList>(),
    updateMemory: endpoint.patch('/v1/memories/:memoryId').body<MemoryPatch>().returns<MemoryItem>(),
    deleteMemory: endpoint.delete('/v1/memories/:memoryId').returns<DeletedRecord>(),
    clearMemories: endpoint.delete('/v1/memories').returns<ClearMemoriesResult>(),
    getPersonalization: endpoint.get('/v1/personalization').returns<Personalization>(),
    updatePersonalization: endpoint
      .patch('/v1/personalization')
      .body<PersonalizationPatch>()
      .returns<Personalization>(),
    listConnectors: endpoint.get('/v1/connectors').returns<ConnectorList>(),
    getConnector: endpoint.get('/v1/connectors/:connectorId').returns<ConnectorDetails>(),
    createConnector: endpoint.post('/v1/connectors').body<CreateConnectorRequest>().returns<ConnectorDetails>(),
    updateConnector: endpoint.patch('/v1/connectors/:connectorId').body<ConnectorPatch>().returns<ConnectorDetails>(),
    deleteConnector: endpoint.delete('/v1/connectors/:connectorId').returns<DeletedRecord>(),
    authorizeConnector: endpoint.post('/v1/connectors/:connectorId/authorize').returns<ConnectorAuthorization>(),
    refreshConnector: endpoint.post('/v1/connectors/:connectorId/refresh').returns<ConnectorDetails>(),
    listTools: endpoint.get('/v1/tools').returns<ToolList>(),
    setToolPermission: endpoint
      .put('/v1/tools/:toolId/permission')
      .body<SetToolPermissionRequest>()
      .returns<ToolInfo>(),
    getConversationContext: endpoint.get('/v1/conversations/:conversationId/context').returns<ConversationContext>(),
    getNewConversationContext: endpoint
      .get('/v1/new-conversation-context')
      .query<NewConversationContextQuery>()
      .returns<NewConversationContext>(),
    updateConversationContext: endpoint
      .patch('/v1/conversations/:conversationId/context')
      .body<ConversationContextPatch>()
      .returns<ConversationContext>(),
    /**
     * Starts the assistant chat's agent session now, as its first reply would (projectless: the person's chats
     * container, never a Scratch project), and answers the chat's context with `agent.sessionId` set, so its harness
     * and Claude account are picked on that session (`setCodeSessionRunsOn`, `updateCodeSession`) before anything is
     * sent (2026-11-30). A
     * chat that has one answers it unchanged. Refused for a messenger conversation (`validation`) and where the app
     * runs no agent sessions (`unavailable`).
     */
    startConversationAgent: endpoint.post('/v1/conversations/:conversationId/agent').returns<ConversationContext>(),
    listSpaces: endpoint.get('/v1/spaces').returns<SpaceList>(),
    getSpace: endpoint.get('/v1/spaces/:spaceId').returns<SpaceDetails>(),
    createSpace: endpoint.post('/v1/spaces').body<SpaceInput>().returns<SpaceDetails>(),
    updateSpace: endpoint.patch('/v1/spaces/:spaceId').body<SpacePatch>().returns<SpaceDetails>(),
    deleteSpace: endpoint.delete('/v1/spaces/:spaceId').returns<DeletedRecord>(),
    addSpaceFile: endpoint.post('/v1/spaces/:spaceId/files').body<AddUploadRequest>().returns<SpaceDetails>(),
    removeSpaceFile: endpoint.delete('/v1/spaces/:spaceId/files/:fileId').returns<SpaceDetails>(),
    listSpaceConversations: endpoint
      .get('/v1/spaces/:spaceId/conversations')
      .query<PageQuery>()
      .returns<CursorPage<ConversationSummary>>(),
    listKnowledgeBases: endpoint.get('/v1/knowledge-bases').returns<KnowledgeBaseList>(),
    getKnowledgeBase: endpoint.get('/v1/knowledge-bases/:knowledgeBaseId').returns<KnowledgeBaseDetails>(),
    createKnowledgeBase: endpoint
      .post('/v1/knowledge-bases')
      .body<KnowledgeBaseInput>()
      .returns<KnowledgeBaseDetails>(),
    deleteKnowledgeBase: endpoint.delete('/v1/knowledge-bases/:knowledgeBaseId').returns<DeletedRecord>(),
    addKnowledgeDocument: endpoint
      .post('/v1/knowledge-bases/:knowledgeBaseId/documents')
      .body<AddUploadRequest>()
      .returns<KnowledgeBaseDetails>(),
    removeKnowledgeDocument: endpoint
      .delete('/v1/knowledge-bases/:knowledgeBaseId/documents/:documentId')
      .returns<KnowledgeBaseDetails>(),
    importConversations: endpoint
      .post('/v1/imports')
      .body<ImportConversationsRequest>()
      .returns<ImportConversationsResult>(),
    listCodeLanes: endpoint.get('/v1/code/projects/:projectId/lanes').query<PageQuery>().returns<LaneList>(),
    markCodeLaneReady: endpoint.post('/v1/code/projects/:projectId/lanes/:laneId/ready').returns<LaneSummary>(),
    discardCodeLane: endpoint.post('/v1/code/projects/:projectId/lanes/:laneId/discard').returns<LaneSummary>(),
    openCodeSessionLane: endpoint.post('/v1/code/projects/:projectId/sessions/:sessionId/lane').returns<LaneSummary>(),
    getCodeBlame: endpoint.get('/v1/code/projects/:projectId/blame').query<CodeBlameQuery>().returns<CodeBlame>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listAgentRuns: (options?: RequestOptions) => request('listAgentRuns', {}, options),
    getAgentRun: (runId: Id, options?: RequestOptions) => request('getAgentRun', { path: { runId } }, options),
    /** Starts a background run; answers it queued (follow it with `getAgentRun` / `listAgentRuns`). */
    startAgentRun: (body: StartAgentRunRequest, options?: RequestOptions) =>
      request('startAgentRun', { body }, options),
    /** Stops a queued or running run; answers it `cancelled` (a finished run answers as it is). */
    cancelAgentRun: (runId: Id, options?: RequestOptions) => request('cancelAgentRun', { path: { runId } }, options),
    listAssistants: (options?: RequestOptions) => request('listAssistants', {}, options),
    createAssistant: (body: AssistantInput, options?: RequestOptions) => request('createAssistant', { body }, options),
    updateAssistant: (assistantId: Id, body: AssistantPatch, options?: RequestOptions) =>
      request('updateAssistant', { path: { assistantId }, body }, options),
    deleteAssistant: (assistantId: Id, options?: RequestOptions) =>
      request('deleteAssistant', { path: { assistantId } }, options),
    listPrompts: (query: PromptListQuery, options?: RequestOptions) => request('listPrompts', { query }, options),
    createPrompt: (body: PromptInput, options?: RequestOptions) => request('createPrompt', { body }, options),
    updatePrompt: (promptId: Id, body: PromptPatch, options?: RequestOptions) =>
      request('updatePrompt', { path: { promptId }, body }, options),
    deletePrompt: (promptId: Id, options?: RequestOptions) => request('deletePrompt', { path: { promptId } }, options),
    listMemories: (options?: RequestOptions) => request('listMemories', {}, options),
    updateMemory: (memoryId: Id, body: MemoryPatch, options?: RequestOptions) =>
      request('updateMemory', { path: { memoryId }, body }, options),
    deleteMemory: (memoryId: Id, options?: RequestOptions) => request('deleteMemory', { path: { memoryId } }, options),
    clearMemories: (options?: RequestOptions) => request('clearMemories', {}, options),
    getPersonalization: (options?: RequestOptions) => request('getPersonalization', {}, options),
    updatePersonalization: (body: PersonalizationPatch, options?: RequestOptions) =>
      request('updatePersonalization', { body }, options),
    listConnectors: (options?: RequestOptions) => request('listConnectors', {}, options),
    getConnector: (connectorId: Id, options?: RequestOptions) =>
      request('getConnector', { path: { connectorId } }, options),
    createConnector: (body: CreateConnectorRequest, options?: RequestOptions) =>
      request('createConnector', { body }, options),
    updateConnector: (connectorId: Id, body: ConnectorPatch, options?: RequestOptions) =>
      request('updateConnector', { path: { connectorId }, body }, options),
    deleteConnector: (connectorId: Id, options?: RequestOptions) =>
      request('deleteConnector', { path: { connectorId } }, options),
    /** The page that signs the backend in to the server (open it through `Platform.openExternal`). */
    authorizeConnector: (connectorId: Id, options?: RequestOptions) =>
      request('authorizeConnector', { path: { connectorId } }, options),
    /** Checks the connection again and re-lists its tools. */
    refreshConnector: (connectorId: Id, options?: RequestOptions) =>
      request('refreshConnector', { path: { connectorId } }, options),
    listTools: (options?: RequestOptions) => request('listTools', {}, options),
    setToolPermission: (toolId: Id, body: SetToolPermissionRequest, options?: RequestOptions) =>
      request('setToolPermission', { path: { toolId }, body }, options),
    getConversationContext: (conversationId: Id, options?: RequestOptions) =>
      request('getConversationContext', { path: { conversationId } }, options),
    getNewConversationContext: (query: NewConversationContextQuery, options?: RequestOptions) =>
      request('getNewConversationContext', { query }, options),
    updateConversationContext: (conversationId: Id, body: ConversationContextPatch, options?: RequestOptions) =>
      request('updateConversationContext', { path: { conversationId }, body }, options),
    startConversationAgent: (conversationId: Id, options?: RequestOptions) =>
      request('startConversationAgent', { path: { conversationId } }, options),
    listSpaces: (options?: RequestOptions) => request('listSpaces', {}, options),
    getSpace: (spaceId: Id, options?: RequestOptions) => request('getSpace', { path: { spaceId } }, options),
    createSpace: (body: SpaceInput, options?: RequestOptions) => request('createSpace', { body }, options),
    updateSpace: (spaceId: Id, body: SpacePatch, options?: RequestOptions) =>
      request('updateSpace', { path: { spaceId }, body }, options),
    deleteSpace: (spaceId: Id, options?: RequestOptions) => request('deleteSpace', { path: { spaceId } }, options),
    addSpaceFile: (spaceId: Id, body: AddUploadRequest, options?: RequestOptions) =>
      request('addSpaceFile', { path: { spaceId }, body }, options),
    removeSpaceFile: (spaceId: Id, fileId: Id, options?: RequestOptions) =>
      request('removeSpaceFile', { path: { spaceId, fileId } }, options),
    listSpaceConversations: (spaceId: Id, query: PageQuery, options?: RequestOptions) =>
      request('listSpaceConversations', { path: { spaceId }, query }, options),
    listKnowledgeBases: (options?: RequestOptions) => request('listKnowledgeBases', {}, options),
    getKnowledgeBase: (knowledgeBaseId: Id, options?: RequestOptions) =>
      request('getKnowledgeBase', { path: { knowledgeBaseId } }, options),
    createKnowledgeBase: (body: KnowledgeBaseInput, options?: RequestOptions) =>
      request('createKnowledgeBase', { body }, options),
    deleteKnowledgeBase: (knowledgeBaseId: Id, options?: RequestOptions) =>
      request('deleteKnowledgeBase', { path: { knowledgeBaseId } }, options),
    /** Adds a finished upload; it is indexed in the background (`status`, `progress` on the document). */
    addKnowledgeDocument: (knowledgeBaseId: Id, body: AddUploadRequest, options?: RequestOptions) =>
      request('addKnowledgeDocument', { path: { knowledgeBaseId }, body }, options),
    removeKnowledgeDocument: (knowledgeBaseId: Id, documentId: Id, options?: RequestOptions) =>
      request('removeKnowledgeDocument', { path: { knowledgeBaseId, documentId } }, options),
    importConversations: (body: ImportConversationsRequest, options?: RequestOptions) =>
      request('importConversations', { body }, options),
    /** The lanes view (A2.21): every lane of the project with ahead/behind, test state, overlaps, merge readiness. */
    listCodeLanes: (projectId: Id, query: PageQuery, options?: RequestOptions) =>
      request('listCodeLanes', { path: { projectId }, query }, options),
    /**
     * Merge back: the lane joins the merge queue (its committed work, gated, onto its base). Refused for a lane with
     * uncommitted changes or nothing ahead of its base; answers the lane as it stands.
     */
    markCodeLaneReady: (projectId: Id, laneId: Id, options?: RequestOptions) =>
      request('markCodeLaneReady', { path: { projectId, laneId } }, options),
    /**
     * Discard: the lane ends without merging (its branch and commits stay; its tree is cleaned up a day later); its chat
     * works in the project's folder from its next turn. Refused for a lane merged or being merged, or while its chat's
     * turn runs; answers the lane, `abandoned`.
     */
    discardCodeLane: (projectId: Id, laneId: Id, options?: RequestOptions) =>
      request('discardCodeLane', { path: { projectId, laneId } }, options),
    /**
     * "Work in its own lane": the chat gets a lane of its own (a worktree on `session/<title>-<id>` from the folder's
     * branch) from its next turn, which merges itself back. Answers its open lane when it has one; refused while its
     * turn runs, for a chat placed elsewhere, or when git cannot make one (not a repository, no commit, the limit).
     */
    openCodeSessionLane: (projectId: Id, sessionId: Id, options?: RequestOptions) =>
      request('openCodeSessionLane', { path: { projectId, sessionId } }, options),
    /** Who wrote a line, and the session whose transcript wrote it (A2.30). */
    getCodeBlame: (projectId: Id, query: CodeBlameQuery, options?: RequestOptions) =>
      request('getCodeBlame', { path: { projectId }, query }, options),
    // @gen:client
  }),
});
