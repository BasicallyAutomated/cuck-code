/**
 * Batched questions with labelled assumptions (A2b.12, DESIGN.md § Harness ideas 8: "a non-blocking question does not
 * stop the agent. It records 'assumed X', carries on, and presents its questions together. Each answer that overturns
 * an assumption creates a follow-up task") and the attention inbox's item (A2b.7). Contract only: the batch tool is
 * lane cc29's, the inbox A2b.7's.
 *
 * The part shapes here are structurally the app contract's (src/api/contract/agent-parts.ts `QuestionBatchPart`,
 * src/api/contract/attention.ts `AttentionItem`); a unit test holds them assignable.
 */

export type BatchQuestionStatus = 'open' | 'answered' | 'dismissed';

/** One question of a batch, with the assumption the agent went on with while it waits. */
export interface BatchQuestion {
  readonly id: string;
  readonly question: string;
  /** "Assumed X": what the agent is doing meanwhile, said in one line. */
  readonly assumption: string;
  /** Options to pick from (empty: a free-text answer); `recommended` marks the agent's own pick. */
  readonly options: readonly {
    readonly id: string;
    readonly label: string;
    readonly recommended: boolean;
  }[];
  /** A blocking question parks the run (`waiting_on_person`); a non-blocking one never does. */
  readonly blocking: boolean;
  readonly status: BatchQuestionStatus;
  readonly answer: { readonly optionIds: readonly string[]; readonly text: string | null } | null;
  /** Set when the answer overturned the assumption: the follow-up task it made, and that task's title. */
  readonly overturned: { readonly taskId: string; readonly title: string } | null;
}

/** The part a session's transcript carries for a batch (kind `question_batch`). */
export interface QuestionBatchPartShape {
  readonly type: 'question_batch';
  readonly id: string;
  readonly questions: readonly BatchQuestion[];
  /** The subagent that asked (null: the session's own agent). */
  readonly askedBy: { readonly subagentId: string; readonly title: string } | null;
  /** The attention item that carries the batch to the person's inbox. */
  readonly attentionId: string | null;
}

/** Whether an answer overturns the assumption: it picked an option other than the recommended one, or wrote text. */
export function overturns(question: BatchQuestion, answer: NonNullable<BatchQuestion['answer']>): boolean {
  const recommended = question.options.filter((option) => option.recommended).map((option) => option.id);
  if (answer.text !== null && answer.text.trim() !== '') return true;
  if (recommended.length === 0) return answer.optionIds.length > 0;
  return answer.optionIds.some((id) => !recommended.includes(id));
}

// ── the attention inbox (A2b.7) ─────────────────────────────────────────────────────────────────────────

export const ATTENTION_KINDS = [
  'permission',
  'question_batch',
  'review',
  'parked',
  'supervisor',
  'spend_tripwire',
  'canary',
] as const;
export type AttentionKind = (typeof ATTENTION_KINDS)[number];

export type AttentionStatus = 'open' | 'done' | 'dismissed';

/** One thing that waits on a person, from any session, automation or the supervisor. */
export interface AttentionItem {
  readonly id: string;
  readonly kind: AttentionKind;
  readonly projectId: string;
  /** The session, the run or the automation it is about. */
  readonly source:
    | { readonly kind: 'session'; readonly sessionId: string }
    | { readonly kind: 'run'; readonly runId: string }
    | { readonly kind: 'automation'; readonly automationRunId: string };
  /** One line (server text). */
  readonly title: string;
  /** Who it waits on; null: anyone with the project's rights. */
  readonly personId: string | null;
  /** The part (`permission_request`, `question_batch`, `review_hunk`) it shows, when it is one. */
  readonly partId: string | null;
  readonly status: AttentionStatus;
  readonly urgency: 'normal' | 'high';
  readonly createdAt: number;
  readonly resolvedAt: number | null;
}
