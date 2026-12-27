/**
 * The crew's shapes (A2.6): one subagent as the crew keeps it, the snapshot a crew bar draws, and what a finished
 * subagent hands back to the agent that started it. Pure types.
 */
import type { Tier } from '@cuckcode/model-routing';
import type {
  ActionRequest,
  EscalationRecord,
  Mode,
  PersonDecision,
  SubagentRole,
  SubagentSpec,
  WorkerModel,
} from '../types.ts';
import type { Worktree } from '../ports.ts';
import type { TokenCount, WorkerSpend } from './worker.ts';

/** By shape and label as well as colour on its card (§ Subagents you can see). */
export type CrewStatus =
  'starting' | 'working' | 'waiting_on_you' | 'waiting_for_machine' | 'done' | 'failed' | 'stopped';

/**
 * Why a subagent stopped before it finished, when it did. `budget.frontier`: a worker on Frontier reached the session's
 * Frontier calls (the escalation chart's cap, its parent's and the crew's calls counted together).
 */
export type StopCause =
  'budget.cost' | 'budget.steps' | 'budget.time' | 'budget.frontier' | 'stopped' | 'parent_stopped';

export interface CrewMember {
  /** Its own session's id (= its ledger context's `subagentId`). */
  readonly id: string;
  /** The session it belongs to: the person's own session at the top of the tree. */
  readonly rootSessionId: string;
  /** The subagent that started it, or null when the root session's agent did. */
  readonly parentId: string | null;
  readonly depth: number;
  readonly role: SubagentRole;
  readonly title: string;
  readonly mode: Mode;
  readonly status: CrewStatus;
  readonly stopCause: StopCause | null;
  /** The live "doing now" line, from its current tool call; null between calls. */
  readonly doingNow: string | null;
  /** Its place in line for a crew slot while `starting`. */
  readonly queuePosition: number | null;
  readonly paused: boolean;
  /** The model its last call ran on, its tier, and why it was picked (A2.33). */
  readonly modelId: string | null;
  readonly tier: Tier | null;
  readonly modelReason: string | null;
  /** Its own spend, and its subtree's (its own plus every subagent below it). */
  readonly ownCostUsd: number;
  readonly costUsd: number;
  /** Calls whose price was unknown, in its subtree: the spend is then a floor, never the whole. */
  readonly unpricedCalls: number;
  readonly steps: number;
  /** The tokens its own calls used. */
  readonly tokens: TokenCount;
  /** Parent by request (./worker.ts): the model its parent named, or null when the ladder and the router decide. */
  readonly worker: WorkerModel | null;
  /**
   * The ladder entry its parent named (start_subagent's `entry`); absent when it named none. The parent chose its
   * model: a reply pinned to the person's pick does not move it (server/features/sessions/hosting.ts › helperOnPick).
   */
  readonly entry?: string;
  /** Its rounds: 1 for its task, one more for each follow-up its parent sent it (`message_subagent`). */
  readonly rounds: number;
  /** The worker it took the task over from, and why, when its parent escalated to it. */
  readonly escalation: EscalationRecord | null;
  /** Its own worktree when the spec names a lane; null when it shares its parent's tree read-only. */
  readonly worktree: Worktree | null;
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly summary: string | null;
  readonly error: string | null;
}

export interface CrewState {
  readonly rootSessionId: string;
  /** Every subagent, nested ones included, in the order they were started. */
  readonly members: readonly CrewMember[];
  /** Rolled up over every subagent (the root's own calls are not crew spend). */
  readonly costUsd: number;
  readonly limit: number | null;
  readonly running: number;
  /** The most that ever ran at once. */
  readonly peak: number;
  /** Named-model workers' spend against the parent doing it alone (./worker.ts); null when no worker was named. */
  readonly workerSpend: WorkerSpend | null;
  /** Frontier calls so far in the session, its crew's included (an escalation to Frontier counts against its cap). */
  readonly frontierCalls: number;
  /** The session's Frontier-call cap now (the project's setting, read live). */
  readonly frontierCap: number;
}

/** What a finished (or stopped) subagent hands back. */
export interface SubagentOutcome {
  readonly subagentId: string;
  readonly status: Extract<CrewStatus, 'done' | 'failed' | 'stopped'>;
  readonly stopCause: StopCause | null;
  /** Its final words (the last model step's text), or null. */
  readonly summary: string | null;
  readonly error: string | null;
  /** Rolled up: its own and its subagents'. */
  readonly costUsd: number;
  readonly durationMs: number;
  readonly worktree: Worktree | null;
  /** The model its last call ran on (what the parent checks against the model it named). */
  readonly modelId: string | null;
  /** The named model, when its parent named one: the parent decides what happens next, never the ladder. */
  readonly worker: WorkerModel | null;
  /** Which round this outcome is (1: its task; 2 on: the follow-ups). */
  readonly round: number;
  /** Not on the entry its parent named: what was asked, what ran instead and why (the ladder's `substitute`). */
  readonly substitute?: string;
  /** The other project it ran in (a cross-project child: its summary is then inside an untrusted frame). */
  readonly project?: { readonly id: string; readonly name: string };
}

/** A follow-up to a finished worker (`message_subagent`): a new round of the same session, its context kept. */
export interface FollowUpRequest {
  /** The session sending it: only the one that started the worker. */
  readonly callerSessionId: string;
  readonly subagentId: string;
  /** The corrections or the next step, in the parent's words. */
  readonly message: string;
  /** A RUNNING worker: steer it now (the message lands at its next step). Without, a running one is refused. */
  readonly steer?: boolean;
}

/** Who asked, for a subagent's question to the person: shown in the parent where the person is. */
export interface AskedBy {
  readonly subagentId: string;
  readonly title: string;
  readonly role: SubagentRole;
}

export type CrewAskPerson = (
  askedBy: AskedBy,
  request: ActionRequest,
  escalation: string | null,
  signal: AbortSignal,
) => Promise<PersonDecision>;

export interface StartRequest {
  /** The session starting it: the root session or one of its subagents. */
  readonly parentSessionId: string;
  readonly spec: SubagentSpec;
  /** The base a lane's worktree branches from (default `HEAD`). */
  readonly base?: string;
  /**
   * Another project to run it in, in the words the model used (its id or name): the crew's `projects` port resolves
   * it for the person, or the start is refused. Absent: the parent's project.
   */
  readonly project?: string;
}

export interface SubagentHandle {
  readonly subagentId: string;
  readonly outcome: Promise<SubagentOutcome>;
}

/** How long a wait may hold its caller (`Crew.waitFor`): it returns null at the first of these. */
export interface WaitLimit {
  readonly timeoutMs?: number;
  /** Fires when the wait should give its caller back now (the person sent its session a message). */
  readonly until?: AbortSignal;
}

/** What a worker is doing, as `peek_subagent` and a wait that returned early say it. */
export interface SubagentProgress {
  readonly subagentId: string;
  readonly title: string;
  readonly status: CrewStatus;
  readonly paused: boolean;
  readonly round: number;
  /** The model its last call ran on. */
  readonly modelId: string | null;
  /** Its current tool call, or null between calls. */
  readonly doingNow: string | null;
  /** Its model calls so far (all rounds). */
  readonly steps: number;
  /** Since its start (its first round), to its end or now. */
  readonly elapsedMs: number;
  /** Its last few steps, oldest first: "ran: …", "failed: …", "said: …". */
  readonly recent: readonly string[];
  /** Its parent's messages not yet handed to it (they land at its next step boundary). */
  readonly waitingMessages: number;
}
