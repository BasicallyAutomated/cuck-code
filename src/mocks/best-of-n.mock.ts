/**
 * Stub data for Best-of-N (A5.9): ALL of its mock data lives here, keyed by endpoint id. `populated`: one run on a
 * hard task, scored: the fast attempt failed the verifier, the two others passed and the cheaper one is recommended;
 * `empty`: no run yet. Timestamps are fixed relative to MOCK_EPOCH_MS.
 */
import type { BestOfNAttemptCard, BestOfNRunCard, BestOfNRunList } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

export const MOCK_BEST_OF_N_RUN = 'bon-run-parser';

const attempt = (over: Partial<BestOfNAttemptCard> & Pick<BestOfNAttemptCard, 'id' | 'label'>): BestOfNAttemptCard => ({
  model: null,
  branch: `best-of-n/${MOCK_BEST_OF_N_RUN.slice(0, 8)}/${over.id.slice(-1)}`,
  status: 'passed',
  spentUsd: 0.4,
  verdict: 'passed',
  reasons: [],
  recommended: false,
  ...over,
});

export function generateBestOfNRun(): BestOfNRunCard {
  return {
    id: MOCK_BEST_OF_N_RUN,
    taskTitle: 'Make the parser handle nested lists',
    reason: 'hard',
    status: 'awaiting_pick',
    capUsd: 10,
    spentUsd: 1.5,
    attempts: [
      attempt({
        id: 'bon-attempt-1',
        label: 'Quick patch',
        model: 'openai/gpt-5-mini',
        status: 'failed',
        spentUsd: 0.2,
        verdict: 'failed',
        reasons: ['tests: 2 of 31 failed on 4f2a1c0'],
      }),
      attempt({ id: 'bon-attempt-2', label: 'Careful refactor', spentUsd: 0.9 }),
      attempt({ id: 'bon-attempt-3', label: 'Lean rewrite', spentUsd: 0.4, recommended: true }),
    ],
    pickedAttemptId: null,
    cleanupAt: null,
  };
}

/** The run once its recommended attempt is picked: the others are kept for an hour. */
export function pickedBestOfNRun(run: BestOfNRunCard, attemptId: string): BestOfNRunCard {
  return {
    ...run,
    status: 'picked',
    pickedAttemptId: attemptId,
    cleanupAt: new Date(MOCK_EPOCH_MS + 60 * 60_000).toISOString(),
    attempts: run.attempts.map((one) => ({
      ...one,
      recommended: false,
      status: one.id === attemptId ? 'picked' : one.status === 'working' ? 'stopped' : 'not_picked',
    })),
  };
}

const NOT_VERIFIED = apiError(
  'validation',
  'Only an attempt the verifier agreed with can be picked.',
  'mock-req-best-of-n-pick',
  false,
);

const mutation = (message: string): MockMutationVariants<BestOfNRunCard> => ({
  success: generateBestOfNRun(),
  error: apiError('validation', message, 'mock-req-best-of-n', false),
});

export function createBestOfNMocks() {
  const run = generateBestOfNRun();
  return {
    listBestOfNRuns: {
      populated: { data: [run] },
      empty: { data: [] },
      error: apiError('not_found', 'The project could not be found.', 'mock-req-best-of-n-list', false),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<BestOfNRunList>,
    getBestOfNRun: {
      populated: run,
      empty: run,
      error: apiError('not_found', 'The run could not be found.', 'mock-req-best-of-n-get', false),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<BestOfNRunCard>,
    openBestOfNRun: mutation('A run needs two or three approaches within the check budget.'),
    addBestOfNAttempt: mutation('The run has spent its check budget.'),
    verifyBestOfNAttempt: mutation('An attempt that is still verifying is not scored again.'),
    pickBestOfNAttempt: { success: pickedBestOfNRun(run, 'bon-attempt-3'), error: NOT_VERIFIED },
    // @gen:mock-variants
  };
}
