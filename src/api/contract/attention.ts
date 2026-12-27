/**
 * Batched questions with labelled assumptions (A2b.12) and the attention inbox's item (A2b.7). DESIGN.md § Harness
 * ideas 8: a non-blocking question does not stop the agent; it records "assumed X", carries on, and presents its
 * questions together; an answer that overturns an assumption creates a follow-up task. The batch tool is lane cc29's,
 * the inbox A2b.7's. Contract only (W3 round 2, lane cc27): the part and the item, no endpoint yet.
 */
import type { Id, IsoTimestamp } from './common.ts';

export type BatchQuestionStatus = 'open' | 'answered' | 'dismissed';

export interface BatchQuestionOption {
  readonly id: Id;
  readonly label: string;
  /** The option the agent went on with (its assumption). */
  readonly recommended: boolean;
}

/** One question of a batch: what is asked, and what the agent assumed meanwhile. */
export interface BatchQuestion {
  readonly id: Id;
  readonly question: string;
  /** "Assumed X" (server text, one line): shown as a labelled assumption on the card. */
  readonly assumption: string;
  /** Empty: a free-text answer. */
  readonly options: readonly BatchQuestionOption[];
  /** A blocking question parks the run until it is answered; a non-blocking one never does. */
  readonly blocking: boolean;
  readonly status: BatchQuestionStatus;
  readonly answer: { readonly optionIds: readonly Id[]; readonly text: string | null } | null;
  /** The follow-up task an overturning answer created (link target), or null. */
  readonly overturned: { readonly taskId: Id; readonly title: string } | null;
}

/** A batch of questions in a transcript; each question is answered with an `answer` action naming its `id`. */
export interface QuestionBatchPart {
  readonly type: 'question_batch';
  readonly id: Id;
  readonly questions: readonly BatchQuestion[];
  /** The subagent that asked (null: the session's own agent). */
  readonly askedBy: { readonly subagentId: Id; readonly title: string } | null;
  /** The attention item that carries the batch to the person's inbox; null until filed. */
  readonly attentionId: Id | null;
}

export type AttentionKind =
  | 'permission'
  | 'question_batch'
  | 'review'
  | 'parked'
  | 'supervisor'
  | 'spend_tripwire'
  /** A canary credential was seen leaving a project (A3.19): its agents are stopped. */
  | 'canary';

export type AttentionStatus = 'open' | 'done' | 'dismissed';

export type AttentionSource =
  | { readonly kind: 'session'; readonly sessionId: Id }
  | { readonly kind: 'run'; readonly runId: Id }
  | { readonly kind: 'automation'; readonly automationRunId: Id }
  /** An outside MCP client (Claude Code) asked through `ask_human` (A4e.2); `label` is the connection's name. */
  | { readonly kind: 'connection'; readonly connectionId: Id; readonly label: string };

/** One thing that waits on a person, from any session, run, automation or the supervisor. */
export interface AttentionItem {
  readonly id: Id;
  readonly kind: AttentionKind;
  readonly projectId: Id;
  readonly source: AttentionSource;
  /** One line (server text). */
  readonly title: string;
  /** Who it waits on; null: anyone with the project's rights. */
  readonly personId: Id | null;
  /** The part it shows (`permission_request`, `question_batch`, `review_hunk`), when it is one. */
  readonly partId: Id | null;
  readonly status: AttentionStatus;
  readonly urgency: 'normal' | 'high';
  readonly createdAt: IsoTimestamp;
  readonly resolvedAt: IsoTimestamp | null;
}
