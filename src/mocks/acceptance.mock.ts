/**
 * Stub data for a project's acceptance list (round two, HORIZON, A5.46): ALL of its mock data, keyed by endpoint id.
 * The populated list holds one item of each state and one proposal waiting for a person; empty is a project with no
 * `.cuck/acceptance.json` yet. Timestamps are fixed relative to MOCK_EPOCH_MS.
 */
import type { CodeAcceptanceView } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_PROJECT_ID } from './code.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

/** A proposal the list does not hold: the `not_found` the server answers. */
export const ACCEPTANCE_PROPOSAL_NOT_FOUND = apiError(
  'not_found',
  'No such proposal.',
  'mock-req-acceptance-proposal-not-found',
  false,
);

const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * 60_000).toISOString();

export const SAMPLE_ACCEPTANCE: CodeAcceptanceView = {
  projectId: SAMPLE_PROJECT_ID,
  path: '.cuck/acceptance.json',
  exists: true,
  error: null,
  enforced: true,
  init: 'pnpm install --frozen-lockfile',
  smoke: 'pnpm typecheck',
  commandsChanged: false,
  items: [
    {
      id: 'A1',
      title: 'The board counts every lane’s lines',
      verify: { kind: 'command', value: 'pnpm vitest run tests/unit/board.test.ts' },
      state: 'passing',
      approved: true,
      lastRun: { passed: true, exitCode: 0, at: at(12), output: 'Test Files  1 passed (1)\n     Tests  6 passed (6)' },
    },
    {
      id: 'A2',
      title: 'A blocked line names what it waits on',
      verify: { kind: 'check', value: 'tests' },
      state: 'failing',
      approved: true,
      lastRun: {
        passed: false,
        exitCode: 1,
        at: at(9),
        output: 'FAIL tests/unit/blockers.test.ts > names the lane\nAssertionError: expected [] to have length 1',
      },
    },
    {
      id: 'A3',
      title: 'Questions show the recommended answer',
      verify: { kind: 'command', value: 'pnpm vitest run tests/unit/questions.test.ts' },
      state: 'unverified',
      approved: true,
      lastRun: null,
    },
    {
      id: 'A4',
      title: 'The board refreshes while it is open',
      verify: { kind: 'command', value: 'pnpm vitest run tests/unit/refresh.test.ts' },
      state: 'unapproved',
      approved: false,
      lastRun: null,
    },
    {
      id: 'A0',
      title: 'The board loads under a second',
      verify: { kind: 'command', value: 'pnpm vitest run tests/unit/board-speed.test.ts' },
      state: 'missing',
      approved: true,
      lastRun: null,
    },
  ],
  counts: { total: 5, passing: 1, failing: 2, unverified: 1, unapproved: 1, missing: 1 },
  specChanged: false,
  spec: '## Goals\n- One board per plan file.\n\n## Non-goals\n- No dates or estimates.\n\n## Done when\n- Every acceptance item passes.',
  proposals: [
    {
      id: '5d0c2c55-2b0e-4a8d-9e8f-1f7b3f0a4c11',
      reason: 'The request also asks for quiet lanes to be named; the list has no item for it.',
      add: [
        {
          id: 'A5',
          title: 'A lane quiet for 30 minutes is named',
          verify: { kind: 'command', value: 'pnpm vitest run tests/unit/quiet.test.ts' },
        },
      ],
      change: [],
      remove: [],
      init: null,
      smoke: null,
      status: 'pending',
      sessionId: 'sess-acceptance-1',
      proposedAt: at(4),
      decidedAt: null,
    },
  ],
  canDecide: true,
};

export const EMPTY_ACCEPTANCE_VIEW: CodeAcceptanceView = {
  projectId: SAMPLE_PROJECT_ID,
  path: '.cuck/acceptance.json',
  exists: false,
  error: null,
  enforced: false,
  init: null,
  smoke: null,
  commandsChanged: false,
  items: [],
  counts: { total: 0, passing: 0, failing: 0, unverified: 0, unapproved: 0, missing: 0 },
  spec: null,
  specChanged: false,
  proposals: [],
  canDecide: true,
};

export function createAcceptanceMocks() {
  return {
    getCodeAcceptance: {
      populated: SAMPLE_ACCEPTANCE,
      empty: EMPTY_ACCEPTANCE_VIEW,
      error: apiError('unavailable', 'The acceptance list is temporarily unavailable.', 'mock-req-acceptance', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<CodeAcceptanceView>,
    acceptCodeAcceptanceProposal: {
      success: SAMPLE_ACCEPTANCE,
      error: apiError('conflict', 'The proposal no longer applies to the list.', 'mock-req-acceptance-accept', false),
    } satisfies MockMutationVariants<CodeAcceptanceView>,
    dropCodeAcceptanceProposal: {
      success: SAMPLE_ACCEPTANCE,
      error: apiError('forbidden', 'You need work access to this project.', 'mock-req-acceptance-drop', false),
    } satisfies MockMutationVariants<CodeAcceptanceView>,
    // @gen:mock-variants
  };
}
