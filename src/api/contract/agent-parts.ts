/**
 * Agent parts: the MessagePart kinds a coding agent's reply carries besides text (`plan`, `file_edit`, `command`,
 * `permission_request`, `test_run`, `checkpoint`; and, from W2's agent runtime, `subagent_started`, `subagent_result`,
 * `question`, `known_unknowns`, `plan_step`, `review_hunk`; from W3, `question_batch` and `hand_back`). Shared building blocks (like ./widgets.ts): the chat engine,
 * the Code tab and the CLI all render them.
 *
 * Built for a renderer registry (docs/coding-architecture.md › Rendering parts):
 *  - each part is SELF-DESCRIBING: everything its card shows is in the part (no lookups into feature state), and its
 *    statuses are closed unions a library component maps to copy and tokens;
 *  - every interaction a card offers is one `AgentPartAction` (approve, deny, accept or reject hunks, restore, stop),
 *    handed to a single callback; the glue sends it with `ApiClient.actOnCodePart(sessionId, action)`;
 *  - `AGENT_PART_TYPES` is the closed list a registry is keyed by (`part.type` → component), so a team adds or
 *    removes a kind in one place.
 * Parts update in place: the stream re-sends `message.part` with the same index as a part's status changes.
 */
import type { Id, IsoTimestamp } from './common.ts';
import type { ModelTier } from './models.ts';
import type { QuestionBatchPart } from './attention.ts';
import type { HandBackPart } from './hand-backs.ts';
import type { HubApprovalPart, HubPublishPart } from './hub-cards.ts';
import type {
  DiffHunk,
  PermissionDecision,
  PermissionMode,
  TestRunStatus,
  TestSummary,
} from '../../../packages/tool-host/src/protocol/index.ts';

export type {
  DiffHunk,
  PermissionDecision,
  PermissionMode,
  TestRunStatus,
  TestSummary,
} from '../../../packages/tool-host/src/protocol/index.ts';

// ── plan ──────────────────────────────────────────────────────────────────────────────────────────

export type PlanTodoStatus = 'pending' | 'in_progress' | 'completed';

export interface PlanTodo {
  readonly id: Id;
  /** What to do, imperative ("Fix the bug in add"). */
  readonly content: string;
  readonly status: PlanTodoStatus;
}

/** The agent's to-do list for the turn; re-sent whole as items change status. */
export interface PlanPart {
  readonly type: 'plan';
  readonly id: Id;
  readonly todos: readonly PlanTodo[];
}

// ── file_edit ─────────────────────────────────────────────────────────────────────────────────────

export type HunkDecision = 'pending' | 'accepted' | 'rejected';

/** One hunk of an edit (unified-diff lines: ` ` context, `-` removed, `+` added) and what the user decided. */
export interface FileEditHunk extends DiffHunk {
  /** 0-based, stable: what a hunk decision names. */
  readonly index: number;
  readonly decision: HunkDecision;
}

export type FileEditAction = 'create' | 'modify' | 'delete';

/**
 * A change to one file. `pending`: proposed, waiting for the user (`ask` mode on a server-hosted session) — accept or
 * reject it whole or per hunk; `applied`: written (all hunks, or the accepted ones); `rejected`: nothing written.
 */
export type FileEditStatus = 'pending' | 'applied' | 'rejected';

export interface FileEditPart {
  readonly type: 'file_edit';
  /** What `decideCodeEdit` names (`editId`). */
  readonly id: Id;
  readonly path: string;
  readonly action: FileEditAction;
  /** The etag of the file the edit was computed against (null for a new file). */
  readonly baseHash: string | null;
  readonly hunks: readonly FileEditHunk[];
  readonly status: FileEditStatus;
  /** One line: what the edit does. */
  readonly summary: string;
  /** The file's etag after the edit was applied (null until then, and for a deletion). */
  readonly resultHash: string | null;
}

// ── command ───────────────────────────────────────────────────────────────────────────────────────

/** `pending`: waiting for permission; `denied`: refused (by the user, the mode or the deny list). */
export type CommandStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'timed_out' | 'denied';

/** A command the agent ran. Live output arrives as realtime `code.output` events with `streamId`. */
export interface CommandPart {
  readonly type: 'command';
  readonly id: Id;
  readonly command: string;
  /** Root-relative working directory (`.` = the project root). */
  readonly cwd: string;
  readonly streamId: Id;
  readonly status: CommandStatus;
  readonly exitCode: number | null;
  /** The output's tail (at most 8 KiB, stdout and stderr interleaved), for the card once it ended. */
  readonly output: string;
  readonly durationMs: number | null;
}

// ── permission_request ────────────────────────────────────────────────────────────────────────────

/** What is asked: changing files, running a program, changing the repository. */
export type PermissionAction = 'edit' | 'execute' | 'vcs';

/** `expired`: its turn ended (stopped, failed, interrupted) before anyone answered; nothing can answer it now. */
export type PermissionRequestStatus = 'pending' | 'allowed' | 'denied' | 'expired';

/** The agent needs permission; the card offers `options` and answers with `respondCodePermission`. */
export interface PermissionRequestPart {
  readonly type: 'permission_request';
  /** The request id (`requestId` of `respondCodePermission`). */
  readonly id: Id;
  readonly action: PermissionAction;
  /** The tool-host tool (`cmd.run`, `test.run`, `fs.write`, `git.commit`, …). */
  readonly tool: string;
  /** One line: the file, the command line, the branch or commit message. */
  readonly target: string;
  /** For `execute`: where it runs (null otherwise). */
  readonly cwd: string | null;
  /** What "allow for this session" allows from now on (`pnpm test:*`, `edits`, `git.commit`). */
  readonly sessionRule: string;
  readonly options: readonly PermissionDecision[];
  readonly status: PermissionRequestStatus;
  readonly decision: PermissionDecision | null;
  /** In `auto` mode, why the reviewer escalated this to the person (its words, shown as text); absent otherwise. */
  readonly reason?: string;
  /** For `expired`: why the turn ended without an answer (developer-facing text). */
  readonly endedReason?: string;
  /**
   * The agent asks to leave plan mode with this plan (Markdown; a Claude Code session's `ExitPlanMode`): the card shows
   * it whole, with Approve plan and Keep planning. Absent on every other card.
   */
  readonly plan?: string;
}

// ── test_run ──────────────────────────────────────────────────────────────────────────────────────

/** A failing test as a card lists it. */
export interface TestFailureSummary {
  readonly fullName: string;
  readonly message: string;
  /** Root-relative file and 1-based line, when the runner reported one. */
  readonly path: string | null;
  readonly line: number | null;
}

export interface TestRunPart {
  readonly type: 'test_run';
  readonly id: Id;
  readonly runId: Id;
  readonly command: string;
  readonly status: 'running' | TestRunStatus;
  readonly summary: TestSummary;
  readonly failures: readonly TestFailureSummary[];
}

// ── checkpoint ────────────────────────────────────────────────────────────────────────────────────

/** A snapshot taken before the agent changed files; restoring it puts them back (`restoreCodeCheckpoint`). */
export interface CheckpointPart {
  readonly type: 'checkpoint';
  readonly id: Id;
  readonly checkpointId: Id;
  readonly label: string;
  /** The files it holds (root-relative). */
  readonly files: readonly string[];
  readonly createdAt: IsoTimestamp;
  /** Set once restored. */
  readonly restoredAt: IsoTimestamp | null;
}

// ── subagent_started / subagent_result (A2.6, A2.7) ──────────────────────────────────────────────────────────────

/** What a subagent is, as its crew card says it: by shape and label as well as colour (§ Subagents you can see). */
export type SubagentStatus =
  'starting' | 'working' | 'waiting_on_you' | 'waiting_for_machine' | 'done' | 'failed' | 'stopped';

export type SubagentRoleName = 'explorer' | 'coder' | 'verifier' | 'researcher' | 'designer' | 'reviewer';

/** One subagent as a chip or a crew card lists it. */
export interface SubagentSummary {
  readonly subagentId: Id;
  readonly role: SubagentRoleName;
  /** A short task title (server text). */
  readonly title: string;
  readonly mode: PermissionMode;
  /** The model it runs on, and why it was picked (A2.33); null until the router chose. */
  readonly modelId: string | null;
  readonly modelReason: string | null;
  readonly status: SubagentStatus;
}

/**
 * Parent by request (2026-11-23): a
 * worker whose model its parent named, or that its parent escalated to. The parent decides after each round (confirm,
 * correct, fix it itself, escalate); the routing ladder never moves it. Its card shows the model and the name it was
 * asked by, its rounds, the escalation that gave it the task, and its tokens (its spend is the node's `costUsd`).
 */
export interface SubagentWorker {
  /** The model its parent named; null for a worker escalated to by tier only (its calls' model is `modelId`). */
  readonly namedModelId: string | null;
  /** The named model's display name, or null with no named model. */
  readonly displayName: string | null;
  /** The words the person or the parent used ("qwen 3.8"); null with no named model. Shown when they differ. */
  readonly asked: string | null;
  /** 1 for its task, one more for each follow-up its parent sent. */
  readonly rounds: number;
  /** The escalation that handed it the task, or null. */
  readonly escalation: SubagentEscalation | null;
  /** Tokens its own calls used. */
  readonly tokens: { readonly input: number; readonly output: number };
}

/** A parent's escalation: the worker that had the task, the tier it went to, and the written reason. */
export interface SubagentEscalation {
  readonly fromSubagentId: Id;
  readonly fromModelId: string | null;
  readonly fromTier: ModelTier | null;
  readonly toModelId: string | null;
  readonly toTier: ModelTier;
  /** The parent's reason (model text, rendered as text). */
  readonly reason: string;
  /** How Frontier was opened, when it went to Frontier. */
  readonly frontierEntry: 'person' | 'strong-failed-twice' | 'large-plan' | null;
}

/**
 * The session's parent-by-request spend: what its workers spent, against an estimate of the parent doing the work
 * alone (the workers' tokens priced at the parent's model). The closing summary's line.
 */
export interface WorkerSpendSummary {
  readonly workers: number;
  readonly workerCostUsd: number;
  /** Worker calls whose price was unknown: the figure is then a floor. */
  readonly unpricedCalls: number;
  readonly parentModelId: string | null;
  /** The estimate; null when the parent's model has no known price (or has not run yet). */
  readonly parentAloneUsd: number | null;
}

/** "Started 3 subagents": one inline chip in the parent's transcript, expanding into the list. */
export interface SubagentStartedPart {
  readonly type: 'subagent_started';
  readonly id: Id;
  readonly subagents: readonly SubagentSummary[];
}

/** A subagent's result back in the parent: a collapsible summary card that links to its full transcript. */
export interface SubagentResultPart {
  readonly type: 'subagent_result';
  readonly id: Id;
  readonly subagent: SubagentSummary;
  /** What it found or did (the subagent's own words, rendered as text). */
  readonly summary: string;
  /** Spend in US dollars, rolled up from its own subagents; null when unknown. */
  readonly costUsd: number | null;
  readonly durationMs: number | null;
}

// ── question (A2.14) ────────────────────────────────────────────────────────────────────────────────────────────

export interface QuestionOption {
  readonly id: Id;
  readonly label: string;
  readonly description: string | null;
  /** The option the agent recommends (§ Planning mode › Ask: each question comes with a recommended one). */
  readonly recommended: boolean;
}

export type QuestionStatus = 'pending' | 'answered' | 'dismissed';

/** A question to the person; answered with an `answer` action. A subagent's question names who asked. */
export interface QuestionPart {
  readonly type: 'question';
  readonly id: Id;
  readonly question: string;
  readonly options: readonly QuestionOption[];
  /** More than one option may be picked. */
  readonly multiple: boolean;
  /** A free-text answer is offered beside the options. */
  readonly allowText: boolean;
  /** The subagent that asked (null: the session's own agent). */
  readonly askedBy: { readonly subagentId: Id; readonly title: string } | null;
  readonly status: QuestionStatus;
  readonly answer: { readonly optionIds: readonly Id[]; readonly text: string | null } | null;
  /**
   * One of several questions the reply asked together (the page's own view: the server never sends it). Each is
   * answered on its card and the last answer sends them all in one message (./question-answers.ts), as Claude Code's
   * question tool takes them; one card's Send used to start the next turn with that answer alone (2026-11-28).
   * `index` from 0; `unanswered`: the OTHER cards of the group with no answer saved yet.
   */
  readonly group?: { readonly index: number; readonly count: number; readonly unanswered: number };
  /** This card's answer, saved on the page until the group's last one sends them all. */
  readonly draft?: QuestionAnswerDraft;
}

/** An answer as a card gives it: the picked choices, or the person's own words. */
export interface QuestionAnswerDraft {
  readonly optionIds: readonly Id[];
  readonly text: string | null;
}

// ── known_unknowns (A2.29) ─────────────────────────────────────────────────────────────────────────────────────

export type KnownUnknownKind = 'untested' | 'assumption' | 'open_question' | 'skipped';

export interface KnownUnknown {
  readonly id: Id;
  readonly kind: KnownUnknownKind;
  /** One line (server text). */
  readonly text: string;
  /** Root-relative file it is about, when it is about one. */
  readonly path: string | null;
}

/** What backed a finished task (HW.14): a passing test, or a check from a machine other than the one it runs on. */
export type TaskVerifiedBy = 'test' | 'second_machine';

export interface TaskVerification {
  readonly state: 'verified' | 'unverified';
  /** Null when unverified. */
  readonly by: TaskVerifiedBy | null;
  /** One line (server text): what backed it, or what is missing. */
  readonly reason: string;
}

/** What a finished task did not prove or settle, said at its end so silence is never read as "all done". */
export interface KnownUnknownsPart {
  readonly type: 'known_unknowns';
  readonly id: Id;
  readonly items: readonly KnownUnknown[];
  /** Whether its success is backed by evidence; absent on a part written before HW.14 (shown as nothing). */
  readonly verification?: TaskVerification;
}

// ── plan_step (A2.24) ──────────────────────────────────────────────────────────────────────────────────────────

export type PlanStepStatus = 'pending' | 'in_progress' | 'done' | 'skipped' | 'blocked';

/** One step of a plan document as it runs: re-sent as its status changes. */
export interface PlanStepPart {
  readonly type: 'plan_step';
  readonly id: Id;
  readonly planId: Id;
  readonly stepId: Id;
  readonly title: string;
  readonly status: PlanStepStatus;
  /** The files it touches (root-relative). */
  readonly files: readonly string[];
  /** The lane it runs in, or null. */
  readonly laneId: Id | null;
}

// ── review_hunk (A2.3) ─────────────────────────────────────────────────────────────────────────────────────────

export type ReviewVerdictStatus = 'pending' | 'approved' | 'changes_requested';

/** One hunk put up for review (the person's per-hunk review, or the reviewer's note on it). */
export interface ReviewHunkPart {
  readonly type: 'review_hunk';
  readonly id: Id;
  readonly path: string;
  readonly hunk: DiffHunk;
  /** Who is reviewing it: the person, or `auto` mode's reviewer (its note in `comment`). */
  readonly by: 'person' | 'reviewer';
  readonly verdict: ReviewVerdictStatus;
  readonly comment: string | null;
}

/**
 * The person's pick on a Choices page (A2c.6), at the start of the turn it starts in the session that proposed the
 * choice: which option of how many, as data beside the text the model reads. Read-only: the pick is already made.
 */
export interface ChoicePickPart {
  readonly type: 'choice_pick';
  readonly id: Id;
  /** The Choices page it was picked on (`/code?choices=<choiceId>`). */
  readonly choiceId: Id;
  readonly question: string;
  readonly option: { readonly id: string; readonly title: string; readonly description: string | null };
  readonly optionCount: number;
  readonly pickedAt: IsoTimestamp;
}

/**
 * Main-turn Auto (A2.39 for the main turn): the routing ladder entry the reply runs on, and the one line why, at the
 * start of a reply the Fast router placed (`modelId: 'auto'`, or no model picked while the session's routing mode is
 * on) or climbed after the last reply failed. Read-only, like a crew card's model line (`SubagentSummary.modelReason`).
 */
export interface ModelRoutePart {
  readonly type: 'model_route';
  readonly id: Id;
  /** The ladder entry (its id in the organisation's list) and its place in it (1-based, of `entries`). */
  readonly entryId: string;
  readonly position: number;
  readonly entries: number;
  /** The model and effort (a `CodeEffort`) the reply asks for (the person's own `/effort` wins over the entry's). */
  readonly modelId: string;
  readonly effort: 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  /** Who placed it: the router, or an escalation after a failed reply (`router` · `escalation` · `rule`). */
  readonly source: 'router' | 'escalation' | 'rule';
  /** The one line why (server text, like `modelReason`). */
  readonly reason: string;
}

// ── steer ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * Where a message the person sent while the reply ran is: `queued` (waiting for the reply's next step; the sending
 * page shows it above its composer), `delivered` (it landed between two of the reply's steps), `carried` (it arrived
 * after the reply's last step, so it starts the next reply: `nextReplyId`), `returned` (the reply was stopped before it
 * landed; it goes back to the composer, unsent).
 */
export type SteerStatus = 'queued' | 'delivered' | 'carried' | 'returned';
export const STEER_STATUSES = ['queued', 'delivered', 'carried', 'returned'] as const satisfies readonly SteerStatus[];

/**
 * A message the person sent while the reply ran (steering, `steerCodeMessage`): it lands between two of the reply's
 * steps, as the person's words, where the agent read them. `id` is the message's client id.
 */
export interface SteerPart {
  readonly type: 'steer';
  readonly id: Id;
  readonly text: string;
  readonly status: SteerStatus;
  readonly sentAt: IsoTimestamp;
  /** `delivered`: how many of the reply's steps came before it (where it landed); null otherwise. */
  readonly afterStep: number | null;
  /** `carried`: the reply it starts (that reply's id); null otherwise. */
  readonly nextReplyId: Id | null;
}

// ── peer message ──────────────────────────────────────────────────────────────────────────────────

/** Where a peer's message reached this reply: between two of its steps, or queued while the chat was idle. */
export type PeerMessageDelivery = 'live' | 'queued';
export const PEER_MESSAGE_DELIVERIES = ['live', 'queued'] as const satisfies readonly PeerMessageDelivery[];

/**
 * A message another of the person's chats (an agent, `send_message`) sent this one, where it reached this reply:
 * `live` (it arrived between two steps while this reply ran) or `queued` (sent while this chat was idle or stopped; it
 * opened this reply). Another agent's words: drawn as data, never as the person's, and never an approval.
 */
export interface PeerMessagePart {
  readonly type: 'peer_message';
  readonly id: Id;
  /** The sender's name in the agent directory (what `send_message` takes). */
  readonly fromName: string;
  readonly fromSessionId: Id;
  /** The sending chat's title. */
  readonly fromTitle: string;
  readonly fromProjectId: Id | null;
  readonly fromProjectName: string | null;
  readonly text: string;
  readonly sentAt: IsoTimestamp;
  readonly delivery: PeerMessageDelivery;
}

export type AgentPart =
  | PlanPart
  | FileEditPart
  | CommandPart
  | PermissionRequestPart
  | TestRunPart
  | CheckpointPart
  | SubagentStartedPart
  | SubagentResultPart
  | QuestionPart
  | KnownUnknownsPart
  | PlanStepPart
  | ReviewHunkPart
  | QuestionBatchPart
  | HandBackPart
  | ChoicePickPart
  | ModelRoutePart
  | HubApprovalPart
  | HubPublishPart
  | SteerPart
  | PeerMessagePart;

export type AgentPartType = AgentPart['type'];

/** The closed list a part-renderer registry is keyed by. */
export const AGENT_PART_TYPES = [
  'plan',
  'file_edit',
  'command',
  'permission_request',
  'test_run',
  'checkpoint',
  'subagent_started',
  'subagent_result',
  'question',
  'known_unknowns',
  'plan_step',
  'review_hunk',
  'question_batch',
  'hand_back',
  'choice_pick',
  'model_route',
  // Hub API 2.3: a proposal parked in AutoHUB and a staged Front Pages publish, each waiting for the person's press.
  'hub_approval',
  'hub_publish',
  // A message the person sent while the reply ran, where it landed (steering).
  'steer',
  // A message another of the person's chats sent this one (`send_message`), where it reached the reply.
  'peer_message',
] as const satisfies readonly AgentPartType[];

export function isAgentPartType(type: string): type is AgentPartType {
  return (AGENT_PART_TYPES as readonly string[]).includes(type);
}

/**
 * Everything a part's card can ask for, in one union (the library component calls `onAction(action)`; the glue
 * calls `ApiClient.actOnCodePart(sessionId, action)`):
 *  - `permission`: answer a `permission_request` (`requestId` = the part's `id`);
 *  - `edit`: accept or reject a `file_edit` whole (`decision`) or per hunk (`hunks`);
 *  - `restore`: restore a `checkpoint` (its `checkpointId`);
 *  - `stop`: stop the turn (the reply stream's cancel; the glue owns the StreamHandle, so it is not a request);
 *  - `answer`: answer a `question` (its `id`), or one question of a `question_batch` (that question's `id`), with
 *    options and/or text;
 *  - `review`: approve a `review_hunk` or ask for changes, with an optional comment;
 *  - `subagent`: pause, resume or stop one subagent (from its crew card or chip).
 * The last three are the agent runtime's (W2); their endpoints arrive with the sessions lane (A2.3).
 */
export type AgentPartAction =
  | { readonly kind: 'permission'; readonly requestId: Id; readonly decision: PermissionDecision }
  | {
      readonly kind: 'edit';
      readonly editId: Id;
      readonly decision?: 'accept' | 'reject';
      readonly hunks?: readonly HunkDecisionRequest[];
    }
  | { readonly kind: 'restore'; readonly checkpointId: Id }
  | { readonly kind: 'stop' }
  | {
      readonly kind: 'answer';
      readonly questionId: Id;
      readonly optionIds: readonly Id[];
      readonly text?: string;
    }
  | {
      readonly kind: 'review';
      readonly partId: Id;
      readonly verdict: Exclude<ReviewVerdictStatus, 'pending'>;
      readonly comment?: string;
    }
  | { readonly kind: 'subagent'; readonly subagentId: Id; readonly op: 'pause' | 'resume' | 'stop' };

/** One hunk's decision (`decideCodeEdit`), with the person's note for the agent (why it was rejected) if any. */
export interface HunkDecisionRequest {
  readonly index: number;
  readonly decision: Exclude<HunkDecision, 'pending'>;
  readonly comment?: string;
}
