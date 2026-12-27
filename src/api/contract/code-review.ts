/**
 * The fresh-context diff reviewer's findings over the API (A5.48; docs/architecture/code-review.md): what the
 * reviewer found in a project's changes, what became of each finding, and the person's decision on it. The server is
 * server/features/code-review; the reviewer is packages/agent-runtime/src/review.
 *
 *  - `listCodeReviewFindings`: the project's findings, newest first: every one still waiting for the person's
 *    decision, plus the newest 100 of any fate; the reviewer's precision here (the share of its recent decided
 *    findings the person confirmed) and the threshold it runs at because of it; and the latest review's outcome
 *    (whether its diff was cut, or whether it found no diff at all), so a partial review is never silent.
 *  - `decideCodeReviewFinding`: the person confirms a finding (a real problem) or dismisses it (not one). Only a
 *    finding the reviewer stood behind can be decided (`returned`, `repeated`); a dismissal lowers the
 *    precision, and under the floor the reviewer sends back only its more severe findings. Work access.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export const CODE_REVIEW_SEVERITIES = ['high', 'medium', 'low'] as const;
export type CodeReviewSeverity = (typeof CODE_REVIEW_SEVERITIES)[number];

/**
 * What became of a finding: only `returned` went back to the coder; `repeated` is one returned earlier in the turn and
 * still there (filed for the person, never sent back twice); `capped` was past the refute pass's cap (never checked,
 * never sent back). The person decides the two the reviewer stood behind.
 */
export const CODE_REVIEW_FATES = [
  'returned',
  'repeated',
  'refuted',
  'unanchored',
  'below-threshold',
  'capped',
] as const;
export type CodeReviewFate = (typeof CODE_REVIEW_FATES)[number];

/** The fates a person may decide on. */
export const CODE_REVIEW_DECIDABLE: readonly CodeReviewFate[] = ['returned', 'repeated'];

export const CODE_REVIEW_DECISIONS = ['confirmed', 'dismissed'] as const;
export type CodeReviewDecision = (typeof CODE_REVIEW_DECISIONS)[number];

export interface CodeReviewFinding {
  readonly id: Id;
  readonly runId: Id;
  readonly sessionId: Id;
  readonly path: string;
  /** The line in the new file, or null for the file as a whole. */
  readonly line: number | null;
  readonly severity: CodeReviewSeverity;
  /** The concrete failure: inputs or state → the wrong result. */
  readonly failure: string;
  readonly fate: CodeReviewFate;
  /** Why it has that fate (the refuter's line, the threshold, the earlier return), or null. */
  readonly reason: string | null;
  /** The model that reviewed, or null. */
  readonly modelId: string | null;
  /** For a `repeated` finding: what the coder said when it stopped with it still there (its reason), or null. */
  readonly coderNote: string | null;
  readonly decision: CodeReviewDecision | null;
  readonly decisionNote: string | null;
  readonly decidedAt: IsoTimestamp | null;
  readonly createdAt: IsoTimestamp;
}

export interface CodeReviewPrecision {
  readonly confirmed: number;
  readonly dismissed: number;
  /** confirmed / decided over the latest `window` decided findings, or null while fewer than `minDecided`. */
  readonly precision: number | null;
  /** The least severe finding the reviewer sends back now (raised under the floor). */
  readonly threshold: CodeReviewSeverity;
  readonly floor: number;
  readonly minDecided: number;
  /** How many of the latest decided findings the precision is counted over. */
  readonly window: number;
}

/** What a review came to: `no-diff` when the turn changed files but there was no diff of them to read. */
export const CODE_REVIEW_OUTCOMES = ['reviewed', 'no-diff'] as const;
export type CodeReviewOutcome = (typeof CODE_REVIEW_OUTCOMES)[number];

/** One review run, as the panel states it. */
export interface CodeReviewRun {
  readonly id: Id;
  readonly sessionId: Id;
  readonly outcome: CodeReviewOutcome;
  /** Whether the diff was cut to fit: only part of the change was read. */
  readonly truncated: boolean;
  readonly diffChars: number;
  /** How many findings it filed (any fate). */
  readonly findings: number;
  readonly createdAt: IsoTimestamp;
}

export interface CodeReviewFindings {
  readonly projectId: Id;
  readonly precision: CodeReviewPrecision;
  /** The project's latest review, or null when none ran. */
  readonly lastRun: CodeReviewRun | null;
  /** Newest first. */
  readonly findings: readonly CodeReviewFinding[];
  /** Whether the caller may decide findings (work access). */
  readonly canDecide: boolean;
}

export interface DecideCodeReviewFindingRequest {
  readonly decision: CodeReviewDecision;
  /** Why, in the person's words (optional). */
  readonly note?: string | null;
}

export const codeReviewApi = defineApi({
  endpoints: {
    listCodeReviewFindings: endpoint.get('/v1/code/projects/:projectId/review-findings').returns<CodeReviewFindings>(),
    decideCodeReviewFinding: endpoint
      .patch('/v1/code/projects/:projectId/review-findings/:findingId')
      .body<DecideCodeReviewFindingRequest>()
      .returns<CodeReviewFindings>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listCodeReviewFindings: (projectId: Id, options?: RequestOptions) =>
      request('listCodeReviewFindings', { path: { projectId } }, options),
    /** Confirms or dismisses one finding; answers the project's findings with the precision updated. */
    decideCodeReviewFinding: (
      projectId: Id,
      findingId: Id,
      body: DecideCodeReviewFindingRequest,
      options?: RequestOptions,
    ) => request('decideCodeReviewFinding', { path: { projectId, findingId }, body }, options),
    // @gen:client
  }),
});
