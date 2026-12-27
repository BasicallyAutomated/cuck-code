/**
 * Stub data for hand-backs (src/api/contract/hand-backs.ts; A2.42): a command the agent was refused in Plan mode,
 * offered back with Run and Copy. ALL of hand-backs' mock data lives here.
 */
import type { HandBackPart } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockVariants } from './types.ts';

export const SAMPLE_HAND_BACK: HandBackPart = {
  type: 'hand_back',
  id: 'hand-back-001',
  kind: 'run',
  command: 'pnpm test -- --run',
  cwd: null,
  sessionId: 'session-001',
  refusal: { ruleId: 'mode.plan', rule: 'Plan reads and plans; it changes nothing except the plan.' },
  // sha-256 of the canonical {"command":"pnpm test -- --run","cwd":null} (src/lib/args-hash.ts).
  argsHash: '3931baab2ec8246b5476fd076bf92e042964324dbb051d5345c3d601b267efe4',
  status: 'offered',
  result: null,
  createdAt: new Date(MOCK_EPOCH_MS - 5 * 60_000).toISOString(),
  ranAt: null,
};

/** What a Run answers in the mock: it ran once, and passed. */
export const SAMPLE_HAND_BACK_RESULT = { exitCode: 0, output: 'Test Files  12 passed (12)\n', durationMs: 4_200 };

export const getHandBackMock = {
  populated: SAMPLE_HAND_BACK,
  empty: SAMPLE_HAND_BACK,
  error: apiError('not_found', 'That card does not exist.', 'mock-req-hand-back', false),
  loading: { delayMs: 1_600 },
} satisfies MockVariants<HandBackPart>;

export const runHandBackMutation = {
  error: apiError('conflict', 'This Run was already used: it needs a fresh approval.', 'mock-req-run-hand-back', false),
};
