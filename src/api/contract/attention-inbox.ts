/**
 * The attention inbox (A2b.7), batched questions' answers (A2b.12) and the morning brief (A2b.14). The item and the
 * question part are in ./attention.ts; this is the endpoints around them (server/features/attention and /briefs).
 * Reading the inbox files what is new from approvals and sessions first (filing is idempotent: one item per source).
 */
import type { AttentionItem, AttentionKind, QuestionBatchPart } from './attention.ts';
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/** An item and whether the person has read it (read items stay open until resolved or dismissed). */
export interface AttentionInboxItem extends AttentionItem {
  readonly read: boolean;
}

export interface AttentionBadge {
  /** Open and unread: the number on the bell. */
  readonly unread: number;
  /** Open, read or not. */
  readonly open: number;
}

export interface AttentionInbox {
  readonly items: readonly AttentionInboxItem[];
  readonly badge: AttentionBadge;
}

export interface ListAttentionQuery {
  /** `open` (default): what still waits; `all`: with what was done or dismissed. */
  readonly state?: 'open' | 'all';
  readonly kind?: AttentionKind;
}

export type MarkAttentionReadRequest = { readonly ids: readonly Id[] } | { readonly all: true };

/** One question of a batch answered: options picked, or text, or both. */
export interface AnswerAttentionQuestionRequest {
  readonly optionIds: readonly Id[];
  readonly text: string | null;
}

// ── the morning brief ───────────────────────────────────────────────────────────────────────────────────────

/** One line of the brief: a session that finished, one that failed, or a thing that waits on the person. */
export interface BriefEntry {
  readonly title: string;
  readonly projectId: Id;
  readonly sessionId: Id | null;
  readonly at: IsoTimestamp;
}

/** What the window cost, from the ledger: priced calls summed, calls with no price counted and named, never as 0. */
export interface BriefCost {
  readonly usd: number;
  readonly calls: number;
  readonly unpricedCalls: number;
}

export interface MorningBrief {
  readonly id: Id;
  /** The person's local day it was made for, `YYYY-MM-DD`: one brief per person per day. */
  readonly day: string;
  readonly timeZone: string;
  readonly generatedAt: IsoTimestamp;
  /** The stretch it covers: since the previous brief, or the last 24 hours. */
  readonly from: IsoTimestamp;
  readonly to: IsoTimestamp;
  readonly finished: readonly BriefEntry[];
  readonly failed: readonly BriefEntry[];
  /** What waits on the person (the inbox's open items) when the brief was made. */
  readonly waiting: readonly BriefEntry[];
  readonly cost: BriefCost;
  /** Nothing finished, failed, waited or was spent: a quiet night, said so. */
  readonly quiet: boolean;
}

export interface BriefPreferences {
  readonly enabled: boolean;
  /** The local hour (0 to 23) the brief is made; the person's morning. */
  readonly hour: number;
  /** An IANA time zone, such as `America/Chicago`. */
  readonly timeZone: string;
}

export interface BriefView {
  /** The latest brief, or null before the first one. */
  readonly brief: MorningBrief | null;
  readonly preferences: BriefPreferences;
}

// @gen:types

export const attentionInboxApi = defineApi({
  endpoints: {
    getAttention: endpoint.get('/v1/attention').query<ListAttentionQuery>().returns<AttentionInbox>(),
    getAttentionBadge: endpoint.get('/v1/attention/badge').returns<AttentionBadge>(),
    markAttentionRead: endpoint.post('/v1/attention/read').body<MarkAttentionReadRequest>().returns<AttentionBadge>(),
    dismissAttention: endpoint.post('/v1/attention/:itemId/dismiss').returns<AttentionBadge>(),
    getAttentionBatch: endpoint.get('/v1/attention/batches/:batchId').returns<QuestionBatchPart>(),
    answerAttentionQuestion: endpoint
      .post('/v1/attention/batches/:batchId/questions/:questionId/answer')
      .body<AnswerAttentionQuestionRequest>()
      .returns<QuestionBatchPart>(),
    getMorningBrief: endpoint.get('/v1/brief').returns<BriefView>(),
    updateBriefPreferences: endpoint.put('/v1/brief/preferences').body<BriefPreferences>().returns<BriefPreferences>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** The inbox: what waits on the signed-in person across approvals, sessions and questions, and the badge. */
    getAttention: (query: ListAttentionQuery, options?: RequestOptions) => request('getAttention', { query }, options),
    getAttentionBadge: (options?: RequestOptions) => request('getAttentionBadge', {}, options),
    markAttentionRead: (body: MarkAttentionReadRequest, options?: RequestOptions) =>
      request('markAttentionRead', { body }, options),
    dismissAttention: (itemId: Id, options?: RequestOptions) =>
      request('dismissAttention', { path: { itemId } }, options),
    /** One batch of questions, as the agent asked them and as they stand. */
    getAttentionBatch: (batchId: Id, options?: RequestOptions) =>
      request('getAttentionBatch', { path: { batchId } }, options),
    /** Answers one question of a batch; an answer that overturns the assumption makes one follow-up task. */
    answerAttentionQuestion: (
      batchId: Id,
      questionId: Id,
      body: AnswerAttentionQuestionRequest,
      options?: RequestOptions,
    ) => request('answerAttentionQuestion', { path: { batchId, questionId }, body }, options),
    /** The latest morning brief and the person's brief settings. */
    getMorningBrief: (options?: RequestOptions) => request('getMorningBrief', {}, options),
    updateBriefPreferences: (body: BriefPreferences, options?: RequestOptions) =>
      request('updateBriefPreferences', { body }, options),
    // @gen:client
  }),
});
