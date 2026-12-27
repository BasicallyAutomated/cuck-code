/**
 * Stub data for the Done panel (A2b.3, A2b.4): ALL of its mock data, keyed by endpoint id. The populated panel is a
 * project on version 3 of its definition (tests and the build required, a lint command reported, the invariants
 * run, mutation testing on), with a pending `/init` draft and two verdicts: the latest task returned because a new
 * test proves nothing, the one before it agreed. Timestamps are fixed relative to MOCK_EPOCH_MS.
 */
import type { CodeDoneView, DoneDefinition, VerifierVerdict } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_PROJECT_ID } from './code.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const MINUTE_MS = 60_000;
const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * MINUTE_MS).toISOString();

/** The signed-in person in this data set (who a save in the mock is by). */
export const MOCK_DONE_EDITOR = 'user-mock-me';

export const SAMPLE_DONE_DEFINITION: DoneDefinition = {
  projectId: SAMPLE_PROJECT_ID,
  version: 3,
  checks: [
    { kind: 'tests', id: 'tests', command: 'pnpm test', filter: null },
    { kind: 'build', id: 'build', command: 'pnpm build' },
    { kind: 'command', id: 'lint', label: 'Lint', command: 'pnpm lint', expectExit: 0 },
    { kind: 'invariants', id: 'invariants', invariantIds: [] },
  ],
  required: ['tests', 'build'],
  mutation: { enabled: true, maxMutants: 8, timeoutMs: 120_000 },
  source: 'person',
  updatedAt: at(90),
};

const RETURNED: VerifierVerdict = {
  taskId: 'task-rounding',
  definitionVersion: 3,
  results: [
    { checkId: 'tests', kind: 'tests', outcome: 'passed', detail: '42 of 42 passed', durationMs: 8_200 },
    { checkId: 'build', kind: 'build', outcome: 'passed', detail: null, durationMs: 21_000 },
    { checkId: 'lint', kind: 'command', outcome: 'failed', detail: 'exited 1', durationMs: 3_100 },
    { checkId: 'invariants', kind: 'invariants', outcome: 'passed', detail: null, durationMs: 40 },
  ],
  mutation: {
    planted: 6,
    caught: 4,
    surviving: [
      {
        id: 'm2',
        path: 'src/round.ts',
        line: 14,
        operator: 'flip-comparison',
        caught: false,
        caughtBy: null,
        timedOut: false,
      },
      {
        id: 'm5',
        path: 'src/round.ts',
        line: 22,
        operator: 'change-constant',
        caught: false,
        caughtBy: null,
        timedOut: false,
      },
    ],
    provesNothing: ['src/round.snapshot.test.ts'],
    skipped: null,
  },
  agrees: false,
  at: at(4),
};

const AGREED: VerifierVerdict = {
  taskId: 'task-parse-dates',
  definitionVersion: 2,
  results: [
    { checkId: 'tests', kind: 'tests', outcome: 'passed', detail: '40 of 40 passed', durationMs: 7_900 },
    { checkId: 'build', kind: 'build', outcome: 'passed', detail: null, durationMs: 20_400 },
  ],
  mutation: { planted: 5, caught: 5, surviving: [], provesNothing: [], skipped: null },
  agrees: true,
  at: at(180),
};

export const SAMPLE_DONE_VIEW: CodeDoneView = {
  projectId: SAMPLE_PROJECT_ID,
  definition: SAMPLE_DONE_DEFINITION,
  versions: [
    { version: 3, source: 'person', updatedAt: at(90), updatedBy: 'user-mock-me' },
    { version: 2, source: 'person', updatedAt: at(600), updatedBy: 'user-mock-me' },
    { version: 1, source: 'prover', updatedAt: at(2_000), updatedBy: null },
  ],
  proposal: {
    definition: {
      ...SAMPLE_DONE_DEFINITION,
      version: 0,
      checks: [
        { kind: 'tests', id: 'test', command: 'pnpm run test', filter: null },
        { kind: 'command', id: 'typecheck', label: 'typecheck', command: 'pnpm run typecheck', expectExit: 0 },
      ],
      required: ['test', 'typecheck'],
      source: 'prover',
      updatedAt: at(30),
    },
    unproven: [{ command: 'pnpm run build', note: 'exited 1' }],
    proposedAt: at(30),
  },
  verdicts: [RETURNED, AGREED],
  canEdit: true,
};

const EMPTY_VIEW: CodeDoneView = {
  projectId: SAMPLE_PROJECT_ID,
  definition: null,
  versions: [],
  proposal: null,
  verdicts: [],
  canEdit: true,
};

export function createDoneDefinitionsMocks() {
  return {
    getCodeDoneDefinition: {
      populated: SAMPLE_DONE_VIEW,
      empty: EMPTY_VIEW,
      error: apiError('unavailable', 'The definition of done is temporarily unavailable.', 'mock-req-done', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CodeDoneView>,
    updateCodeDoneDefinition: {
      success: SAMPLE_DONE_VIEW,
      error: apiError('conflict', 'Someone saved a newer version.', 'mock-req-done-save', false),
    } satisfies MockMutationVariants<CodeDoneView>,
    proposeCodeDoneDefinition: {
      success: SAMPLE_DONE_VIEW,
      error: apiError('validation', 'Nothing was proven to propose.', 'mock-req-done-propose', false),
    } satisfies MockMutationVariants<CodeDoneView>,
    acceptCodeDoneProposal: {
      success: SAMPLE_DONE_VIEW,
      error: apiError('not_found', 'There is no proposal to accept.', 'mock-req-done-accept', false),
    } satisfies MockMutationVariants<CodeDoneView>,
    dropCodeDoneProposal: {
      success: SAMPLE_DONE_VIEW,
      error: apiError('not_found', 'There is no proposal to drop.', 'mock-req-done-drop', false),
    } satisfies MockMutationVariants<CodeDoneView>,
    // @gen:mock-variants
  };
}
