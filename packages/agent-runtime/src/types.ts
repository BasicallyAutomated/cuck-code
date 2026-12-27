/**
 * The agent runtime's types (A2.1): what a session, a turn and a step are, the five modes and their ceilings, a
 * subagent's spec, tool tiers, the ledger contexts and tripwires. Pure types plus a few constants; nothing here does
 * I/O or imports a host. One owner for the wave (the A2 contract lane): other lanes ask for an additive change.
 *
 * docs/architecture/agent-runtime.md is the prose; docs/design/DESIGN.md § One agent runtime, § Permission modes,
 * § Modes, § Subagents you can see and § AI spend are the design it follows.
 */
import type { PermissionDecision, PermissionMode } from '@cuckcode/tool-host/protocol';
import type { FrontierEntry, Tier, TierRequest } from '@cuckcode/model-routing';
import type { ModelEffort } from './loop/request.ts';
import type { Refusal } from './gate.ts';

/**
 * The Standard Schema `vendor` of every schema the runtime writes by hand (its tools' inputs, plans, subagent specs).
 * A stable identifier, never the brand.
 */
export const SCHEMA_VENDOR = 'agent-runtime';

// ── modes ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The five modes, from the least to the most a session may do without a person: `plan` reads and plans, `ask`
 * (Manual) asks before every change, `acceptEdits` (Auto-edit) runs edits and asks for the rest, `auto` puts every
 * action in front of the reviewer, `bypass` asks nobody. They are the tool-host protocol's modes (1.2), so a session's
 * mode is the mode its host runs in.
 */
export type Mode = PermissionMode;

/** In order of what they allow: a subagent's mode and a ceiling compare by this order. */
export const MODES = ['plan', 'ask', 'acceptEdits', 'auto', 'bypass'] as const satisfies readonly Mode[];

/** The names people use (§ Modes): the copy key's last segment (`…mode.manual`), never the wire value. */
export const MODE_NAMES = {
  plan: 'plan',
  ask: 'manual',
  acceptEdits: 'autoEdit',
  auto: 'auto',
  bypass: 'bypass',
} as const satisfies Readonly<Record<Mode, string>>;
export type ModeName = (typeof MODE_NAMES)[Mode];

/**
 * The permission keys that unlock the two guarded modes (roles data, A1.4); the other three need project access. Stable
 * identifiers, never derived from the brand: a rebrand keeps every grant. They are the reference server's person grants
 * of the same names (server/core/auth/permissions.ts).
 */
export const MODE_CEILING_KEYS = {
  auto: 'code.mode.auto',
  bypass: 'code.mode.bypass',
} as const satisfies Partial<Readonly<Record<Mode, string>>>;

/**
 * The highest mode a person may pick in a project: from their keys (`MODE_CEILING_KEYS`) and the machine's rules,
 * which never widen it. A lane may lower it (a risky lane in Manual), never raise it.
 */
export interface ModeCeiling {
  readonly max: Mode;
  /** Why the ceiling is where it is, for the mode picker ("bypass needs code.mode.bypass"). */
  readonly reason: 'keys' | 'machine' | 'lane' | 'organization';
}

// ── ledger ────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * What a model call (or any cost) is billed under (§ AI spend › New contexts): every A2 call lands on the ledger with
 * one of these, and spend rolls up from a subagent to its session to its project.
 */
export type LedgerContext =
  | { readonly kind: 'project'; readonly projectId: string }
  | { readonly kind: 'session'; readonly projectId: string; readonly sessionId: string }
  | {
      readonly kind: 'subagent';
      readonly projectId: string;
      readonly sessionId: string;
      readonly subagentId: string;
    }
  | { readonly kind: 'task'; readonly projectId: string; readonly sessionId: string; readonly taskId: string }
  | { readonly kind: 'automationRun'; readonly projectId: string; readonly runId: string }
  | {
      readonly kind: 'reviewerCheck';
      readonly projectId: string;
      readonly sessionId: string;
      readonly checkId: string;
    };

export type LedgerContextKind = LedgerContext['kind'];

export const LEDGER_CONTEXT_KINDS = [
  'project',
  'session',
  'subagent',
  'task',
  'automationRun',
  'reviewerCheck',
] as const satisfies readonly LedgerContextKind[];

// ── tools ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The four tiers (§ One agent runtime › Four tiers of tools): 1 built-in, 2 software installed in a sandbox,
 * 3 an MCP server's, 4 written by the agent for itself (run only in a sandbox or on a leased machine).
 */
export type ToolTier = 1 | 2 | 3 | 4;

/**
 * What a non-read tool does, for the runtime's gate (the host's own gate still decides host calls).
 * `control` is starting or stopping another of the person's own chats (start_session, stop_session; 2026-12-07):
 * it runs without asking in Auto-edit, Auto and Bypass, asks in Manual, is refused in Plan (`modeVerdict`, ./gate.ts).
 */
export type ToolEffect = 'edit' | 'execute' | 'vcs' | 'network' | 'memory' | 'control';

// ── sessions, turns, steps ─────────────────────────────────────────────────────────────────────────────────────

export type ProfileName = 'code' | 'chat';

export type SessionStatus = 'idle' | 'running' | 'waiting' | 'parked' | 'closed';

export interface AgentSession {
  readonly id: string;
  readonly projectId: string;
  readonly profile: ProfileName;
  readonly mode: Mode;
  /** The parent session for a subagent; null for a person's own session. */
  readonly parentId: string | null;
  /** A subagent's spec (null for a top-level session). */
  readonly subagent: SubagentSpec | null;
  readonly title: string;
  readonly status: SessionStatus;
  /** What its model calls are billed under. */
  readonly ledger: LedgerContext;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export type TurnStatus = 'running' | 'done' | 'stopped' | 'failed' | 'interrupted';

/** One call the model asked for in a step. */
export interface StepToolCall {
  readonly id: string;
  readonly name: string;
  readonly input: unknown;
}

/** A gate's or a tool's answer to one call, as the model and the transcript see it. */
/**
 * Why a call was not run for want of a person's or a rule's yes: never `failed`, which a model reads as a broken
 * tool and retries or reports as a hang. `declined_by_person`: the person said no; `refused_by_rule`: a deny rule,
 * a protected path or plan mode said no; `awaiting_approval`: it needs a person's approval and none was given.
 */
export type ApprovalReason = 'declined_by_person' | 'refused_by_rule' | 'awaiting_approval';

/**
 * Why a call on a machine stopped before the machine answered (never `failed`, which reads as a broken tool):
 * `cancelled_by_person`: the person stopped it; `lease_ended`: its lease ended under it (a person, the kill switch, a
 * revoke, the hub); `machine_not_answering`: the machine's worker did not answer in time; `still_running_no_output`:
 * a command printed nothing and had not ended by its quiet deadline, and was stopped (run it in the background, or give
 * it a timeout of its own).
 */
export type MachineCallReason =
  'cancelled_by_person' | 'lease_ended' | 'machine_not_answering' | 'still_running_no_output';

export type StepToolOutcome =
  | { readonly ok: true; readonly value: unknown }
  | {
      readonly ok: false;
      /** `refused`: the mode, the reviewer or the person said no; `invalid`: bad input; the rest come from the tool. */
      readonly reason:
        ApprovalReason | MachineCallReason | 'refused' | 'invalid' | 'withheld' | 'gap' | 'failed' | 'unknown_tool';
      readonly message: string;
      /** A refusal's rule and what would let it run (../gate.ts › Refusal; A2.42): set on every `refused`. */
      readonly refusal?: Refusal;
    };

export type Step =
  | {
      readonly kind: 'model';
      readonly index: number;
      readonly text: string;
      readonly toolCalls: readonly StepToolCall[];
      readonly stopReason: ModelStopReason;
      readonly modelId: string | null;
      readonly tier: Tier | null;
      /**
       * The call's reasoning, whole, as the model streamed it (absent: none, or a turn saved before 2026-11-22). Shown
       * to the person (./loop/reasoning.ts), never sent back to the model.
       */
      readonly thinking?: string;
      /** How long that reasoning ran: its first delta to its last, by the runtime clock. */
      readonly thinkingMs?: number;
    }
  | {
      readonly kind: 'tool';
      readonly index: number;
      readonly call: StepToolCall;
      readonly outcome: StepToolOutcome;
      /** How it was allowed: a read, the mode, the reviewer, the person; `refused` when it was not. */
      readonly decision: GateDecision;
      readonly durationMs: number;
      /**
       * An outside engine's call made by one of the engine's OWN subagents (Claude Code's forwarded subagent and
       * workflow steps): the id of the call that started that subagent. Absent: the agent itself made it.
       */
      readonly by?: string;
      /**
       * A digest of the call's whole input when `call.input` holds only a summary of it (an outside engine's step names
       * an Edit's file, not the edit): two calls of one name and one digest are the same call. Absent: `call.input` is
       * the whole input.
       */
      readonly inputKey?: string;
    };

export type ModelStopReason = 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' | 'cancelled' | 'error';

export interface Turn {
  readonly id: string;
  readonly sessionId: string;
  readonly status: TurnStatus;
  /** What the person (or the parent agent) asked. */
  readonly input: string;
  readonly steps: readonly Step[];
  readonly startedAt: number;
  readonly endedAt: number | null;
  /** Why it failed or was cut short (developer-facing, never secrets); null otherwise. */
  readonly error: string | null;
  /** A failure the model port named (a `done` with `failure`): what the host's reply says instead of a bare error. */
  readonly failureCode?: TurnFailureCode;
  /**
   * The person's messages that landed while the turn ran (steering, ./loop/steer.ts), in the order they landed: each
   * reached the model at a step boundary, after `afterStep` of the turn's steps. Absent: none landed.
   */
  readonly steers?: readonly TurnSteer[];
  /**
   * Cuck Code's own short notes during the turn (the loop breaker stepped in: ./loop/loop-breaker.ts), in order, each
   * after `afterStep` of its steps. Never the model's words, nor the person's. Absent: none.
   */
  readonly notes?: readonly TurnNote[];
}

/** One of Cuck Code's own notes in a turn, and where in it. */
export interface TurnNote {
  readonly text: string;
  readonly afterStep: number;
}

/** One message the person sent while a turn ran, and where in the turn it landed. */
export interface TurnSteer {
  /** The host's id for it (the client's message id). */
  readonly id: string;
  readonly text: string;
  /** How many of the turn's steps came before it: the model saw it with the next call after them. */
  readonly afterStep: number;
}

/**
 * The failures a model port names (`done.failure`): `model_unavailable` is the person's picked model that could not
 * run, and nothing else was run in its place (the host's billing router, 2026-11-25).
 */
export type TurnFailureCode = 'model_unavailable';

/**
 * The kinds of part a turn's transcript carries besides text: the contract's agent parts
 * (src/api/contract/agent-parts.ts `AGENT_PART_TYPES`, which a unit test holds equal to this list). The runtime
 * passes parts through; a host's renderer narrows them by `type`.
 */
export const PART_KINDS = [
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
  // W3 (cc27): a batch of non-blocking questions with labelled assumptions (A2b.12, ./contract/questions.ts).
  'question_batch',
  // W3 (cc57): a command or action handed back to the person with Run and Copy (A2.42, src/api/contract/hand-backs.ts).
  'hand_back',
  // W3 (cc55): the person's pick on a Choices page, at the start of the turn it starts (A2c.6, ./contract/choices.ts).
  'choice_pick',
  // Main-turn Auto (A2.39): the ladder entry a reply the router placed runs on, at the start of the reply.
  'model_route',
  // Hub API 2.3 (tools/autohub): a proposal parked in AutoHUB, a Front Pages publish staged there (src/api/contract/hub-cards.ts).
  'hub_approval',
  'hub_publish',
  // Steering (2026-11-29): a message the person sent while the reply ran, where it landed (./loop/steer.ts).
  'steer',
  // A message another of the person's chats sent this one (send_message), where it reached the reply.
  'peer_message',
] as const;
export type PartKind = (typeof PART_KINDS)[number];

/** A part as the runtime handles it: its kind and id; the rest is the contract's shape for that kind. */
export interface Part {
  readonly type: PartKind;
  readonly id: string;
}

// ── the gate ──────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * How an action was decided: `read` and `mode` need nobody; `reviewer` is `auto`'s allow; `person` was asked; `host`:
 * the tool host's own gate decided (a host-gated tool), asking back through the runtime when it had to.
 */
export type GateDecision = 'read' | 'mode' | 'reviewer' | 'person' | 'host' | 'refused';

/** One action that needs a decision, as the reviewer and the person see it (one line, never a file's contents). */
export interface ActionRequest {
  readonly sessionId: string;
  readonly tool: string;
  readonly effect: ToolEffect;
  /** The file, the command line, the branch, the URL. */
  readonly target: string;
  /** What "allow for this session" would allow from now on, when the host offers it. */
  readonly sessionRule: string | null;
}

export type PersonDecision = PermissionDecision;

// ── subagents ─────────────────────────────────────────────────────────────────────────────────────────────────

export const SUBAGENT_ROLES = ['explorer', 'coder', 'verifier', 'researcher', 'designer', 'reviewer'] as const;
export type SubagentRole = (typeof SUBAGENT_ROLES)[number];

export interface SubagentBudget {
  /** Spend cap in US dollars (null: the parent's remaining budget). */
  readonly maxCostUsd: number | null;
  readonly maxSteps: number | null;
  readonly maxWallMs: number | null;
}

/**
 * What a parent asks for when it starts a subagent (§ Subagents you can see, § Worktrees). Its mode is never above
 * its parent's (`subagentMode`), its tier above the router's needs a reason (`TierRequest`), and a lane gives it its
 * own worktree through the `GitPort`.
 */
export interface SubagentSpec {
  readonly role: SubagentRole;
  /** A short task title for its crew card. */
  readonly title: string;
  /** What it is asked to do (the parent's words). */
  readonly task: string;
  readonly budget: SubagentBudget;
  readonly mode: Mode;
  /** The lane it works in (its own worktree and path claims), or null to share the parent's tree read-only. */
  readonly lane: { readonly laneId: string; readonly branch: string } | null;
  readonly tier: TierRequest | null;
  /**
   * Parent by request: the model the parent NAMED for this worker ("have qwen do it"). Set, the parent decides what
   * happens after each round (confirm, correct, fix it itself, escalate) and the routing ladder never assigns or climbs
   * it (./subagents/worker.ts). Absent or null: the ladder and the router, as before.
   */
  readonly worker?: WorkerModel | null;
  /** The worker this one took the task over from, and why (an escalation the parent chose); absent or null: none. */
  readonly escalation?: EscalationRecord | null;
  /**
   * Another project it works in (a cross-project child, ./subagents/crew.ts › CrossProjectPort): the project the host
   * resolved for the person, by id and name. Absent or null: its parent's project.
   */
  readonly project?: { readonly id: string; readonly name: string } | null;
  /**
   * The parent chose a Claude Code session for this subagent (2026-11-28): it runs
   * as one on the project's Claude account (or the linked one it names, `accountId`) with this model and effort, and its
   * outcome goes back to the parent, which decides (the ladder never assigns or climbs it). Absent or null: the host's
   * default for its crew.
   */
  readonly claudeCode?: ClaudeCodeChoice | null;
  /**
   * Which agent the parent chose to run it (`start_subagent`'s `harness`, 2026-11-29): `cuck-code` is this
   * app's own agent, also in a Claude Code session's crew (whose members otherwise run as Claude Code); `claude-code`
   * is a Claude Code session (`claudeCode` then holds its model and effort). Absent or null: the crew's default.
   */
  readonly harness?: SubagentHarness | null;
}

/** The agents a subagent can run on (`SubagentSpec.harness`): this app's own, or a Claude Code session. */
export const SUBAGENT_HARNESSES = ['cuck-code', 'claude-code'] as const;
export type SubagentHarness = (typeof SUBAGENT_HARNESSES)[number];

/** The model and effort a parent picked for a Claude Code subagent (`SubagentSpec.claudeCode`). */
export interface ClaudeCodeChoice {
  /**
   * As Claude Code's `--model` takes it: an alias (`opus`, `sonnet`, `haiku`) or a `claude-…` model id; null: Claude
   * Code's own default for the account (`harness: 'claude-code'` with no model).
   */
  readonly model: string | null;
  /** As its `--effort` takes it; null: Claude Code's own default. */
  readonly effort: ClaudeCodeEffort | null;
  /**
   * The linked Claude account the parent named for it (`claudeCode.account`, 2026-12-07), by its id as the host
   * resolved it at the start; the host checks it again at each turn and refuses it, never another account, when the
   * person may no longer use it. Absent: the crew's account (the project's, or the root chat's pick), as before.
   */
  readonly accountId?: string;
}

/** Claude Code's effort levels (`--effort`), the same as `EngineEffort` (./contract/engines.ts). */
export type ClaudeCodeEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** A model a parent named for a worker, as the catalogue resolved it from the words it used. */
export interface WorkerModel {
  /** The catalogue id its calls ask for (`fireworks/qwen3p8-coder`). */
  readonly modelId: string;
  readonly displayName: string;
  readonly tier: Tier;
  /** The words the parent or the person used ("qwen 3.8"): the card says both when they differ. */
  readonly asked: string;
  /** The effort its calls ask for, or null for the model's default. */
  readonly effort: ModelEffort | null;
  /**
   * The project's default worker model (its settings) rather than one the parent named: the parent asked for this
   * app's own agent with no model. Its card says so. Absent or false: named by the parent.
   */
  readonly projectDefault?: boolean;
}

/** One escalation: the parent handed a worker's task to a stronger model of its choosing, with its written reason. */
export interface EscalationRecord {
  /** The worker that had the task. */
  readonly fromSubagentId: string;
  /** What it ran on (its named model, else the model its last call ran on); null before its first call. */
  readonly fromModelId: string | null;
  readonly fromTier: Tier | null;
  /** The model the parent named for the new worker, or null when it asked for a tier only. */
  readonly toModelId: string | null;
  readonly toTier: Tier;
  readonly reason: string;
  /** How Frontier was opened, when the new tier is Frontier (a person, or strong failed twice). */
  readonly frontierEntry: FrontierEntry | null;
}

// ── tripwires ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A memory that fires when work touches something (§ Harness ideas, A2.27/A2.28): at a step boundary the runtime
 * checks each tripwire's trigger against the step's calls and, on a match, puts the memory in front of the model.
 * A runtime record in the session/project store; `@cuckcode/memory` keeps its four kinds.
 */
export interface Tripwire {
  readonly id: string;
  readonly projectId: string;
  readonly trigger: {
    /** A root-relative glob over the paths a call names (`server/core/db/**`). */
    readonly pathGlob?: string;
    /** A regular expression over a call's target (a command line, a URL). */
    readonly pattern?: string;
    /** A tool name (`git.commit`). */
    readonly toolName?: string;
  };
  /** The memory it surfaces (`@cuckcode/memory` id). */
  readonly memoryId: string;
  readonly createdAt: number;
}

// ── events ────────────────────────────────────────────────────────────────────────────────────────────────────

/** What a running turn tells its watcher (the server's stream, the local app, a test). */
export type RuntimeEvent =
  | { readonly type: 'turn.started'; readonly turnId: string; readonly sessionId: string }
  | { readonly type: 'text.delta'; readonly turnId: string; readonly text: string }
  | {
      readonly type: 'thinking.delta';
      readonly turnId: string;
      readonly text: string;
      /** When it arrived (the runtime clock's ms): what a host times the reasoning by, the same on a replay. */
      readonly at?: number;
    }
  | { readonly type: 'step'; readonly turnId: string; readonly step: Step }
  | {
      readonly type: 'part';
      readonly turnId: string;
      readonly part: Part;
      /**
       * How many of the turn's steps came before it, stamped by a host that keeps the turn's events (the server's
       * live registry), so a saved reply puts the card where it was shown: after those steps, before the next.
       */
      readonly afterStep?: number;
    }
  /** What the turn is doing between its parts (./loop/activity.ts); `null`: nothing a part does not already say. */
  | { readonly type: 'activity'; readonly turnId: string; readonly activity: TurnActivity | null }
  | { readonly type: 'turn.ended'; readonly turn: Turn };

/**
 * What a running turn is doing while no part says it (2026-11-25): waiting for the model's first word of a call (`note`: a model server of the person's own is starting its
 * model, or finishing another answer), the model writing a tool call's arguments (a long file write), or the reviewer
 * deciding an action in `auto`. `at`: when it began (the runtime clock's ms).
 */
export type TurnActivity =
  | {
      readonly kind: 'model';
      readonly at: number;
      readonly note?: 'model-starting' | 'model-busy';
      /** Where the model is being loaded, when the server says ("qwen4-35b-a3b on node7 (RTX 5090)"). */
      readonly detail?: string;
    }
  | { readonly kind: 'writing_tool'; readonly at: number; readonly tool: string; readonly target: string | null }
  | { readonly kind: 'reviewing'; readonly at: number; readonly target: string }
  /** The turn's older steps are being summarised to save context (./compaction/turn.ts), before its next call. */
  | { readonly kind: 'compacting'; readonly at: number }
  /**
   * A tool call has started and is running (2026-12-07, the owner: long silent turns): which tool, a short summary of its
   * argument, and how long it may run (`timeoutMs`; null: the tool names none).
   */
  | {
      readonly kind: 'running_tool';
      readonly at: number;
      readonly callId: string;
      readonly tool: string;
      readonly target: string;
      readonly timeoutMs: number | null;
    };

// W3's contracts (lane cc27: queue and parking, done, questions, supervisor, hooks, engines, replays) are in
// ./contract/ and exported from the package root.
