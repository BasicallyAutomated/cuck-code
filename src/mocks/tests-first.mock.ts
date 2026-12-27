/**
 * Stub data for tests-first mode (A5.10): ALL of its mock data, keyed by endpoint id. The populated card is the
 * sample session waiting for approval: two test files proven to fail on the current code (one with two of three
 * failing). Empty is the mode switched off. Timestamps are fixed relative to MOCK_EPOCH_MS.
 */
import type { CodeTestsFirst } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_SESSION_ID } from './code.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * 60_000).toISOString();

export const SAMPLE_TESTS_FIRST: CodeTestsFirst = {
  sessionId: SAMPLE_SESSION_ID,
  on: true,
  phase: 'awaiting_approval',
  tests: [
    {
      path: 'tests/rounding.test.ts',
      total: 3,
      passed: 1,
      failed: 2,
      crashed: false,
      hash: 'a1f3c09e',
      approvedHash: null,
    },
    {
      path: 'tests/currency.test.ts',
      total: 1,
      passed: 0,
      failed: 1,
      crashed: false,
      hash: '7be2d410',
      approvedHash: null,
    },
  ],
  approvedAt: null,
  changed: [],
  feedback: null,
  refusal: null,
  canAnswer: true,
  updatedAt: at(4),
};

export const TESTS_FIRST_OFF: CodeTestsFirst = {
  sessionId: SAMPLE_SESSION_ID,
  on: false,
  phase: null,
  tests: [],
  approvedAt: null,
  changed: [],
  feedback: null,
  refusal: null,
  canAnswer: false,
  updatedAt: null,
};

export function createTestsFirstMocks() {
  return {
    getCodeSessionTestsFirst: {
      populated: SAMPLE_TESTS_FIRST,
      empty: TESTS_FIRST_OFF,
      error: apiError('unavailable', 'Tests-first mode is temporarily unavailable.', 'mock-req-tests-first', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<CodeTestsFirst>,
    setCodeSessionTestsFirst: {
      success: { ...SAMPLE_TESTS_FIRST, phase: 'writing', tests: [], canAnswer: false },
      error: apiError(
        'forbidden',
        'Only the session’s own person may switch tests-first mode.',
        'mock-req-tf-set',
        false,
      ),
    } satisfies MockMutationVariants<CodeTestsFirst>,
    answerCodeSessionTestsFirst: {
      success: { ...SAMPLE_TESTS_FIRST, phase: 'implementing', approvedAt: at(1), canAnswer: false },
      error: apiError('conflict', 'no tests are waiting for approval', 'mock-req-tf-answer', false),
    } satisfies MockMutationVariants<CodeTestsFirst>,
    // @gen:mock-variants
  };
}
