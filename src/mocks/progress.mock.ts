/**
 * Stub data for the progress board: ALL of its mock data lives here, keyed by endpoint id (the `?mock=` grammar picks
 * a variant). The populated board is a small ledger-style plan counted by hand: two waves, three phases, two lanes
 * (one quiet), a line waiting on a person's answer, one on a machine, one on another lane, and two open questions.
 * Timestamps are fixed relative to MOCK_EPOCH_MS, so every run is reproducible.
 */
import type { ProgressBoard, ProgressView } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const MINUTE_MS = 60_000;
const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * MINUTE_MS).toISOString();

export const MOCK_PLAN = { path: 'LEDGER.md', title: 'Project ledger' } as const;

export const MOCK_QUESTION_ID = 'batch-1-q1';
export const MOCK_BATCH_ID = 'batch-1';

export function generateProgressBoard(): ProgressBoard {
  return {
    plan: MOCK_PLAN,
    totals: { done: 6, left: 5, blocked: 3, total: 11 },
    waves: [
      { key: 'W2', label: 'Wave 2', counts: { done: 4, left: 1, blocked: 0, total: 5 } },
      { key: 'W3', label: 'Wave 3', counts: { done: 2, left: 3, blocked: 3, total: 5 } },
      { key: 'none', label: 'No wave named', counts: { done: 0, left: 1, blocked: 0, total: 1 } },
    ],
    phases: [
      { key: 'A1', label: 'A1', counts: { done: 4, left: 0, blocked: 0, total: 4 } },
      { key: 'A2b', label: 'A2b', counts: { done: 2, left: 3, blocked: 3, total: 5 } },
      { key: 'A3', label: 'A3', counts: { done: 0, left: 2, blocked: 0, total: 2 } },
    ],
    lanesAvailable: true,
    lanes: [
      {
        laneId: 'lane-board',
        title: 'A2b.18 progress board',
        branch: 'cc/cc51',
        status: 'active',
        lines: ['A2b.18'],
        sessionIds: ['session-board'],
        currentStep: 'edit_file: server/features/progress/board.ts',
        lastActivityAt: at(2),
        quiet: false,
      },
      {
        laneId: 'lane-budget',
        title: 'A2b.16 check budget',
        branch: 'cc/cc50',
        status: 'active',
        lines: ['A2b.16'],
        sessionIds: ['session-budget'],
        currentStep: 'run_tests: tests/node/budget',
        lastActivityAt: at(47),
        quiet: true,
      },
    ],
    blocked: [
      {
        id: 'A2b.16',
        title: 'Check budget and a token-conservative mode',
        wave: 'W3',
        phase: 'A2b',
        blockers: [
          {
            kind: 'question',
            text: 'question batch-1-q1: which preset is the default',
            ref: MOCK_QUESTION_ID,
            state: 'open',
            resolved: false,
          },
        ],
      },
      {
        id: 'A2b.17',
        title: 'The engine protects itself',
        wave: 'W3',
        phase: 'A2b',
        blockers: [
          {
            kind: 'machine',
            text: 'the macOS VM for the memory-group proof',
            ref: 'macOS VM',
            state: 'offline',
            resolved: false,
          },
        ],
      },
      {
        id: 'A3.20',
        title: 'The browser T2 run',
        wave: 'W3',
        phase: 'A3',
        blockers: [{ kind: 'lane', text: 'A2b.18 (the page it walks)', ref: 'A2b.18', state: 'open', resolved: false }],
      },
    ],
    questions: [
      {
        batchId: MOCK_BATCH_ID,
        questionId: MOCK_QUESTION_ID,
        sessionId: 'session-budget',
        question: 'Which check preset is the default for a new project?',
        assumption: 'Assumed: Balanced',
        options: [
          { id: 'batch-1-q1-o1', label: 'Full', recommended: false },
          { id: 'batch-1-q1-o2', label: 'Balanced', recommended: true },
          { id: 'batch-1-q1-o3', label: 'Conservative', recommended: false },
        ],
        recommended: 'Balanced',
        blocking: false,
        unblocks: [{ id: 'A2b.16', title: 'Check budget and a token-conservative mode' }],
      },
      {
        batchId: MOCK_BATCH_ID,
        questionId: 'batch-1-q2',
        sessionId: 'session-budget',
        question: 'Should a quiet lane page its owner after an hour?',
        assumption: 'Assumed: no, only flag it',
        options: [],
        recommended: null,
        blocking: false,
        unblocks: [],
      },
    ],
    queue: { queued: 2, running: 1 },
    quietAfterMinutes: 20,
    generatedAt: at(0),
  };
}

export function createProgressMocks() {
  const board = generateProgressBoard();
  return {
    getCodeProgress: {
      populated: { plans: [MOCK_PLAN], board },
      empty: { plans: [], board: null },
      error: apiError('unavailable', 'The progress board is temporarily unavailable.', 'mock-req-progress', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ProgressView>,
    answerCodeProgressQuestion: {
      success: { plans: [MOCK_PLAN], board },
      error: apiError('conflict', 'That question was already answered.', 'mock-req-progress-answer', false),
    } satisfies MockMutationVariants<ProgressView>,
  };
}
