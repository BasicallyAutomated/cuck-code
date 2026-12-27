/**
 * The session view's transport (A2.19): everything the chat kit needs from whoever hosts a conversation. The kit
 * never fetches; a host implements this once:
 *  - the app (A2.3, W2): the server's sessions API and its stream;
 *  - AutoHUB's LLM Chat (C1e.1): its tRPC procedures and the `/api/llm-chat/stream` SSE (turns that re-attach);
 *  - tests and the gallery: a scripted in-memory transcript.
 *
 * Contract:
 *  - `messages` pages backwards from the newest; `stream` delivers the live changes after what was listed, each
 *    event once and in order (a host that re-attaches, like LLM Chat's server-side turns, replays from its cursor);
 *  - `send` resolves when the host accepted the message; the reply arrives through `stream`;
 *  - `actOnPart` is every interaction a part's card offers (approve, deny, accept or reject hunks, restore, answer a
 *    question, review a hunk, pause or stop a subagent);
 *  - `stop` ends the turn in flight; it is idempotent;
 *  - `crew` (optional) feeds the crew bar (A2.7): the session's subagents, live. A host without subagents omits it,
 *    and the view shows no crew bar.
 */
import type {
  AgentPartAction,
  Id,
  Message,
  MessagePart,
  StreamLifecycleEvent,
  SubagentSummary,
  SubagentWorker,
  WorkerSpendSummary,
} from '../types.ts';

export interface MessagePage {
  /** Oldest first within the page. */
  readonly messages: readonly Message[];
  /** Pass to `messages` for the page before; null at the start of the conversation. */
  readonly before: string | null;
}

export interface SessionSendRequest {
  /** The client's stable row key for the person's message (echoed back by the host). */
  readonly clientMessageId: string;
  /** The row key for the reply placeholder while it streams. */
  readonly assistantClientMessageId: string;
  readonly content: string;
  readonly attachmentIds?: readonly Id[];
  readonly modelId?: Id;
}

/** Live changes to a session's transcript. Text arrives as `delta` (coarse is fine); everything else as events. */
export type SessionStreamEvent =
  | StreamLifecycleEvent
  | { readonly type: 'message.delta'; readonly messageId: Id; readonly seq: number; readonly delta: string };

export interface SessionStreamHandlers {
  event(event: SessionStreamEvent): void;
  /** The stream ended for good (the session closed, access was lost): the view stops showing it as live. */
  closed?(reason: 'ended' | 'forbidden' | 'error'): void;
}

/** What acting on a part returned: the part as it now is (null when the action left nothing to show). */
export type PartActionResult = MessagePart | null;

/** The extra checks a check budget can plan for a task (A2b.16): stable identifiers, never shown as they are. */
export type CrewCheckKind =
  'reviewer' | 'verifierDepth' | 'mutation' | 'ladderReview' | 'planCritic' | 'research' | 'supervisor';

/** A subagent's planned checks (the contract's `SubagentChecks`, read in part): its risk and what runs. */
export interface CrewChecksView {
  readonly risk: 'low' | 'medium' | 'high';
  readonly checks: readonly {
    readonly kind: CrewCheckKind;
    readonly run: boolean;
    /** A push, a deploy, Full access or a line's proof needs it: it runs whatever the switch says. */
    readonly required: boolean;
  }[];
}

/**
 * One subagent as the crew bar and its cards draw it (the contract's `SubagentNode` fields; the live ones optional, so
 * a host that knows only the summary still feeds the bar).
 */
export interface CrewMemberView extends SubagentSummary {
  /** The subagent that started it, or null when the session's own agent did. */
  readonly parentId: Id | null;
  /** The live one-line "doing now", from its current tool call (data: a tool name and what it is about). */
  readonly doingNow?: string | null;
  /** Its to-do list's progress ("3 of 5"). */
  readonly progress?: { readonly done: number; readonly total: number } | null;
  /** Its place in line while it waits for a crew place or a machine. */
  readonly queuePosition?: number | null;
  readonly machineId?: string | null;
  /** Spend in US dollars, its own subagents included. */
  readonly costUsd?: number | null;
  readonly startedAt?: string | null;
  readonly endedAt?: string | null;
  /** The supervisor's read on it. */
  readonly supervisor?: 'green' | 'amber' | 'red' | null;
  readonly paused?: boolean;
  /** The checks its task's budget planned (A2b.16); absent or null: none planned yet, and the card says nothing. */
  readonly checks?: CrewChecksView | null;
  /**
   * Parent by request: the model its parent named (and the name it was asked by), its rounds, the escalation that gave
   * it the task and its tokens; absent or null for a subagent the ladder routes, and the card shows none of it.
   */
  readonly worker?: SubagentWorker | null;
}

/** The crew bar's line: "4 subagents · 3 working · 1 waiting on you · $0.42 · 4 of 6 allowed" (§ Subagents you can see). */
export interface CrewSnapshot {
  /** Every subagent of the session, nested ones included (`parentId` says where each hangs). */
  readonly members: readonly CrewMemberView[];
  /** Spend so far in US dollars, rolled up; null when unknown. */
  readonly costUsd: number | null;
  /** How many may run at once (the concurrency cap), or null for no cap. */
  readonly allowed: number | null;
  /** Parent by request: the workers' spend against the parent alone; absent or null when no worker was named. */
  readonly workerSpend?: WorkerSpendSummary | null;
}

export interface CrewHandlers {
  update(snapshot: CrewSnapshot): void;
}

export interface SessionTransport {
  readonly sessionId: Id;
  messages(before: string | null, signal?: AbortSignal): Promise<MessagePage>;
  stream(handlers: SessionStreamHandlers): () => void;
  send(request: SessionSendRequest): Promise<void>;
  actOnPart(messageId: Id, action: AgentPartAction): Promise<PartActionResult>;
  stop(): Promise<void>;
  /** The crew bar's live data; returns the unsubscribe. Absent: the host runs no subagents. */
  crew?(handlers: CrewHandlers): () => void;
}
