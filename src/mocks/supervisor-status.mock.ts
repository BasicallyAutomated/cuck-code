/**
 * Stub data for the supervisor chip (A2b.8) and the spend tripwire (A2b.13): ALL of their mock data, keyed by
 * endpoint id. The populated project has one session the supervisor nudged and then restarted (amber) and one that is
 * fine; the organisation's tripwire is armed. Timestamps are fixed relative to MOCK_EPOCH_MS.
 */
import {
  SUPERVISOR_PROTECTION_KEYS,
  type CodeSupervisorStatus,
  type SpendTripwireStatus,
  type SupervisorEvent,
  type SupervisorProtectionValues,
  type SupervisorThresholdValues,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_PROJECT_ID } from './code.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const MINUTE_MS = 60_000;
const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * MINUTE_MS).toISOString();

export const MOCK_SUPERVISED_SESSION = 'session-rounding';

const DEFAULT_THRESHOLDS: SupervisorThresholdValues = {
  stalledMinutes: 10,
  loopRepeats: 5,
  loopWindowSteps: 30,
  unansweredMinutes: 15,
  burnUsd: 2,
  burnWindowMinutes: 30,
  queueStuckMinutes: 10,
  judgeEveryMinutes: 12,
  escalateAfterMinutes: 5,
};

/** Every protection on (the default). */
export const ALL_PROTECTIONS_ON = Object.fromEntries(
  SUPERVISOR_PROTECTION_KEYS.map((key) => [key, true]),
) as SupervisorProtectionValues;

const finding = (minutesAgo: number) =>
  ({
    kind: 'looping',
    target: { kind: 'session', sessionId: MOCK_SUPERVISED_SESSION },
    evidence: 'fs.edit failed 6 times with "no match for the old text"',
    source: 'mechanical',
    at: at(minutesAgo),
  }) as const;

const EVENTS: readonly SupervisorEvent[] = [
  {
    id: 'sup-event-2',
    finding: finding(3),
    action: { kind: 'restart_from_checkpoint', checkpointId: 'turn:started' },
    health: 'amber',
    at: at(3),
  },
  {
    id: 'sup-event-1',
    finding: finding(9),
    action: {
      kind: 'nudge',
      message: 'Status check from the supervisor: say what you have done so far and your next concrete step.',
    },
    health: 'amber',
    at: at(9),
  },
];

export const SAMPLE_SUPERVISOR: CodeSupervisorStatus = {
  projectId: SAMPLE_PROJECT_ID,
  health: 'amber',
  targets: [
    {
      key: `session:${MOCK_SUPERVISED_SESSION}`,
      sessionId: MOCK_SUPERVISED_SESSION,
      health: 'amber',
      signal: 'looping',
      lastAction: 'restart_from_checkpoint',
      updatedAt: at(3),
    },
    {
      key: 'session:session-parse',
      sessionId: 'session-parse',
      health: 'green',
      signal: null,
      lastAction: null,
      updatedAt: at(40),
    },
  ],
  events: EVENTS,
  thresholds: {
    organization: {},
    project: { stalledMinutes: 8 },
    effective: { ...DEFAULT_THRESHOLDS, stalledMinutes: 8 },
  },
  // The project turned thought-loop protection off; the rest follow the defaults.
  protections: {
    organization: {},
    project: { thoughtLoops: false },
    effective: { ...ALL_PROTECTIONS_ON, thoughtLoops: false },
  },
  canEditProject: true,
  canEditOrganization: false,
};

const EMPTY_SUPERVISOR: CodeSupervisorStatus = {
  projectId: SAMPLE_PROJECT_ID,
  health: 'green',
  targets: [],
  events: [],
  thresholds: { organization: {}, project: {}, effective: DEFAULT_THRESHOLDS },
  protections: { organization: {}, project: {}, effective: ALL_PROTECTIONS_ON },
  canEditProject: true,
  canEditOrganization: false,
};

export const SAMPLE_TRIPWIRE: SpendTripwireStatus = {
  state: 'armed',
  trip: null,
  rateUsdPerHour: 1.2,
  baselineUsdPerHour: 0.9,
  settings: { enabled: true, factor: 4, floorUsdPerHour: 5, windowMinutes: 15, baselineHours: 24 },
  rules: [
    { id: 'fast', windowMinutes: 15, maxUsd: 15, enabled: true, billedUsd: 1.28, equivalentUsd: 3.4 },
    { id: 'sustained', windowMinutes: 60, maxUsd: 40, enabled: true, billedUsd: 2.1, equivalentUsd: 16.2 },
  ],
  resumeGraceMinutes: 30,
  graceUntil: null,
  relative: false,
  canManage: false,
};

export const SAMPLE_TRIPPED: SpendTripwireStatus = {
  ...SAMPLE_TRIPWIRE,
  state: 'tripped',
  rateUsdPerHour: 48,
  trip: {
    type: 'spend_tripwire.paused',
    id: 'trip-1',
    scope: { kind: 'organization', orgId: 'org-mock' },
    rateUsdPerHour: 48,
    baselineUsdPerHour: 0.9,
    factor: 4,
    windowMs: 15 * MINUTE_MS,
    pausedRuns: 3,
    at: at(2),
    rule: { windowMinutes: 15, maxUsd: 15 },
    billedUsd: 16.4,
    equivalentUsd: 14.31,
    contributors: [
      { sessionId: 'session-mock-1', label: 'Fix the checkout tests', accountLabel: 'Team API key', usd: 12.1 },
      { sessionId: null, label: 'knowledge.embed', accountLabel: 'Fireworks', usd: 4.3 },
    ],
    stoppedTurns: [{ sessionId: 'session-mock-1', title: 'Fix the checkout tests' }],
  },
};

export function createSupervisorStatusMocks() {
  return {
    getCodeSupervisor: {
      populated: SAMPLE_SUPERVISOR,
      empty: EMPTY_SUPERVISOR,
      error: apiError('unavailable', 'The supervisor is temporarily unavailable.', 'mock-req-supervisor', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CodeSupervisorStatus>,
    updateCodeSupervisorThresholds: {
      success: SAMPLE_SUPERVISOR,
      error: apiError('forbidden', 'You cannot change these thresholds.', 'mock-req-supervisor-save', false),
    } satisfies MockMutationVariants<CodeSupervisorStatus>,
    updateCodeSupervisorProtections: {
      success: SAMPLE_SUPERVISOR,
      error: apiError('forbidden', 'You cannot change these protections.', 'mock-req-supervisor-protections', false),
    } satisfies MockMutationVariants<CodeSupervisorStatus>,
    getSpendTripwire: {
      populated: SAMPLE_TRIPWIRE,
      empty: { ...SAMPLE_TRIPWIRE, state: 'off', settings: { ...SAMPLE_TRIPWIRE.settings, enabled: false } },
      error: apiError('unavailable', 'The spend tripwire is temporarily unavailable.', 'mock-req-tripwire', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<SpendTripwireStatus>,
    updateSpendTripwire: {
      success: SAMPLE_TRIPWIRE,
      error: apiError('forbidden', 'Only an admin can change the tripwire.', 'mock-req-tripwire-save', false),
    } satisfies MockMutationVariants<SpendTripwireStatus>,
    resumeSpendTripwire: {
      success: SAMPLE_TRIPWIRE,
      error: apiError('forbidden', 'Only an admin can resume the agents.', 'mock-req-tripwire-resume', false),
    } satisfies MockMutationVariants<SpendTripwireStatus>,
    // @gen:mock-variants
  };
}
