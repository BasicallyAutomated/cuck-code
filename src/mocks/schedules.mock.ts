/**
 * Stub data for scheduled and looping tasks (A5.5): ALL of their mock data, keyed by endpoint id. The populated project
 * has two schedules (a weekday morning summary held to business hours, and the dependency watch) and the last three
 * fired runs; the session's loop is one that stopped at its condition after three runs. Timestamps are fixed relative
 * to MOCK_EPOCH_MS.
 */
import type { CodeLoop, CodeSchedule, CodeScheduleRun, CodeSchedules, CodeSessionLoop } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_PROJECT_ID, SAMPLE_SESSION_ID } from './code.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * 60_000).toISOString();

export const SAMPLE_SCHEDULE: CodeSchedule = {
  id: 'schedule-morning-summary',
  projectId: SAMPLE_PROJECT_ID,
  kind: 'prompt',
  prompt: 'Summarise last night’s failing tests and open a plan to fix the worst one.',
  cron: '0 9 * * 1-5',
  utcOffsetMinutes: 0,
  businessHours: { days: [1, 2, 3, 4, 5], fromHour: 8, toHour: 18 },
  mode: 'plan',
  enabled: true,
  runs: 3,
  maxRuns: null,
  lastSlotAt: at(60),
  createdAt: at(4 * 24 * 60),
};

export const SAMPLE_WATCH_SCHEDULE: CodeSchedule = {
  id: 'schedule-dependency-watch',
  projectId: SAMPLE_PROJECT_ID,
  kind: 'dependency_watch',
  prompt: 'Check the project’s dependencies for advisories and new releases.',
  cron: '0 6 * * *',
  utcOffsetMinutes: 0,
  businessHours: null,
  mode: 'plan',
  enabled: true,
  runs: 4,
  maxRuns: null,
  lastSlotAt: at(4 * 60),
  createdAt: at(5 * 24 * 60),
};

const runs: readonly CodeScheduleRun[] = [
  {
    id: 'schedule-run-3',
    scheduleId: SAMPLE_SCHEDULE.id,
    slotAt: at(60),
    sessionId: 'code-session-sched-3',
    firedAt: at(60),
  },
  { id: 'schedule-run-w', scheduleId: SAMPLE_WATCH_SCHEDULE.id, slotAt: at(240), sessionId: null, firedAt: at(240) },
  {
    id: 'schedule-run-2',
    scheduleId: SAMPLE_SCHEDULE.id,
    slotAt: at(24 * 60 + 60),
    sessionId: 'code-session-sched-2',
    firedAt: at(24 * 60 + 60),
  },
];

export const SAMPLE_LOOP: CodeLoop = {
  id: 'loop-tests-pass',
  sessionId: SAMPLE_SESSION_ID,
  prompt: 'Fix one failing test, then run the tests.',
  until: 'all tests pass',
  maxIterations: 10,
  iterations: 3,
  state: 'done',
  stoppedBy: 'condition',
  detail: 'all tests pass',
  startedAt: at(20),
  endedAt: at(12),
};

export function createSchedulesMocks() {
  return {
    getCodeSchedules: {
      populated: { schedules: [SAMPLE_SCHEDULE, SAMPLE_WATCH_SCHEDULE], runs },
      empty: { schedules: [], runs: [] },
      error: apiError('unavailable', 'Schedules are temporarily unavailable.', 'mock-req-schedules', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<CodeSchedules>,
    createCodeSchedule: {
      success: { ...SAMPLE_SCHEDULE, id: 'schedule-new', runs: 0, lastSlotAt: null },
      error: apiError(
        'validation',
        'The schedule is refused: the cron expression is not five valid fields.',
        'mock-req-schedule-create',
        false,
      ),
    } satisfies MockMutationVariants<CodeSchedule>,
    deleteCodeSchedule: {
      success: null,
      error: apiError('not_found', 'The schedule does not exist.', 'mock-req-schedule-delete', false),
    } satisfies MockMutationVariants<null>,
    getCodeSessionLoop: {
      populated: { loop: SAMPLE_LOOP },
      empty: { loop: null },
      error: apiError('unavailable', 'Loops are temporarily unavailable.', 'mock-req-loop', true),
      loading: { delayMs: 600 },
    } satisfies MockVariants<CodeSessionLoop>,
    startCodeSessionLoop: {
      success: {
        loop: { ...SAMPLE_LOOP, iterations: 0, state: 'running', stoppedBy: null, detail: null, endedAt: null },
      },
      error: apiError('conflict', 'A loop is already running in this session.', 'mock-req-loop-start', false),
    } satisfies MockMutationVariants<CodeSessionLoop>,
    stopCodeSessionLoop: {
      success: { loop: { ...SAMPLE_LOOP, state: 'done', stoppedBy: 'cancelled', detail: null } },
      error: apiError('not_found', 'The session does not exist.', 'mock-req-loop-stop', false),
    } satisfies MockMutationVariants<CodeSessionLoop>,
    // @gen:mock-variants
  };
}
