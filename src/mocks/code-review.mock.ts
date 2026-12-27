/**
 * Stub data for the diff reviewer's findings (A5.48): ALL of its mock data, keyed by endpoint id. The populated view
 * is the sample project after two reviews: a high finding sent back and confirmed, a high one sent back and still
 * open, a medium one still there after it was sent back, and one the refute pass dropped; empty is a project never
 * reviewed.
 * Timestamps are fixed relative to MOCK_EPOCH_MS.
 */
import type { CodeReviewFinding, CodeReviewFindings } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_PROJECT_ID, SAMPLE_SESSION_ID } from './code.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

/** A finding the project does not hold: the `not_found` the server answers. */
export const CODE_REVIEW_FINDING_NOT_FOUND = apiError(
  'not_found',
  'No such finding.',
  'mock-req-review-finding-not-found',
  false,
);

const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * 60_000).toISOString();

const finding = (
  id: string,
  over: Partial<CodeReviewFinding> & Pick<CodeReviewFinding, 'path' | 'severity' | 'failure' | 'fate'>,
): CodeReviewFinding => ({
  id,
  runId: 'review-run-2',
  sessionId: SAMPLE_SESSION_ID,
  line: null,
  reason: null,
  modelId: 'claude-opus-5-5',
  coderNote: null,
  decision: null,
  decisionNote: null,
  decidedAt: null,
  createdAt: at(12),
  ...over,
});

export const SAMPLE_REVIEW_FINDINGS: readonly CodeReviewFinding[] = [
  finding('review-finding-1', {
    path: 'src/math/divide.ts',
    line: 14,
    severity: 'high',
    failure: 'divide(1, 0) → returns Infinity where the task asks for a RangeError',
    fate: 'returned',
    reason: 'the guard checks b < 0, so b = 0 reaches the division',
  }),
  finding('review-finding-2', {
    path: 'src/math/round.ts',
    line: 8,
    severity: 'medium',
    failure: 'round(2.675, 2) → 2.67, not the 2.68 the acceptance list asks for (floating-point halfway case)',
    fate: 'repeated',
    reason: 'returned earlier in this turn and still there',
    coderNote: 'Out of scope: the task fixes division only; rounding is tracked separately.',
  }),
  finding('review-finding-3', {
    path: 'src/math/divide.ts',
    line: 3,
    severity: 'low',
    failure: 'an unused import of `assert` → nothing fails',
    fate: 'refuted',
    reason: 'not a defect: nothing reads it and the build does not fail',
  }),
  finding('review-finding-4', {
    runId: 'review-run-1',
    path: 'src/math/add.ts',
    line: 5,
    severity: 'high',
    failure: 'add(2, 3) → -1: the change subtracts',
    fate: 'returned',
    decision: 'confirmed',
    decidedAt: at(40),
    createdAt: at(45),
  }),
];

export const SAMPLE_CODE_REVIEW: CodeReviewFindings = {
  projectId: SAMPLE_PROJECT_ID,
  precision: { confirmed: 1, dismissed: 0, precision: null, threshold: 'low', floor: 0.8, minDecided: 5, window: 50 },
  lastRun: {
    id: 'review-run-2',
    sessionId: SAMPLE_SESSION_ID,
    outcome: 'reviewed',
    truncated: true,
    diffChars: 60_000,
    findings: 3,
    createdAt: at(12),
  },
  findings: SAMPLE_REVIEW_FINDINGS,
  canDecide: true,
};

export const EMPTY_CODE_REVIEW: CodeReviewFindings = {
  projectId: SAMPLE_PROJECT_ID,
  precision: { confirmed: 0, dismissed: 0, precision: null, threshold: 'low', floor: 0.8, minDecided: 5, window: 50 },
  lastRun: null,
  findings: [],
  canDecide: true,
};

export function createCodeReviewMocks() {
  return {
    listCodeReviewFindings: {
      populated: SAMPLE_CODE_REVIEW,
      empty: EMPTY_CODE_REVIEW,
      error: apiError('unavailable', 'The review findings are temporarily unavailable.', 'mock-req-review', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<CodeReviewFindings>,
    decideCodeReviewFinding: {
      success: SAMPLE_CODE_REVIEW,
      error: apiError('forbidden', 'You need work access to this project.', 'mock-req-review-decide', false),
    } satisfies MockMutationVariants<CodeReviewFindings>,
    // @gen:mock-variants
  };
}
