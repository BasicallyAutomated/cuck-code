/**
 * Stub data for multi-machine runs: ALL of its mock data lives here, keyed by endpoint id (the `?mock=` grammar picks
 * a variant). The populated list is one LIVE run (a game server and its first client in the server host's sandbox,
 * a second client Direct on vega, which a lan-mode sandbox cannot reach) and one on a run network that timed out
 * and was torn down. `liveRunAt(step)` is the live run after `step` polls, so the view's live updates are testable.
 * Timestamps are fixed relative to MOCK_EPOCH_MS, so every run is reproducible.
 */
import type {
  CodeReplay,
  CodeSessionFork,
  CodeSessionLineage,
  Run,
  RunArtifactContent,
  RunRole,
  RunsList,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_SESSION_ID } from './code.mock.ts';
import { apiError } from './errors.ts';
import { createMatrixMocks } from './test-matrices.mock.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const at = (secondsAgo: number): string => new Date(MOCK_EPOCH_MS - secondsAgo * 1000).toISOString();

export const MOCK_RUN_PROJECT = 'proj-tiny-math';
export const MOCK_LIVE_RUN = 'run-live-0001';

const role = (fields: Partial<RunRole> & Pick<RunRole, 'name' | 'order' | 'placement' | 'state'>): RunRole => ({
  machineId: null,
  machineName: 'server host',
  address: null,
  startedAt: null,
  readyAt: null,
  endedAt: null,
  exitCode: null,
  reason: null,
  logTail: '',
  ...fields,
});

/** The live run after `step` polls: 0 the second client is starting, 1 it is up, 2 and on everything passed. */
export function liveRunAt(step: number): Run {
  const done = step >= 2;
  return {
    id: MOCK_LIVE_RUN,
    projectId: MOCK_RUN_PROJECT,
    sessionId: null,
    name: 'lobby join',
    state: done ? 'passed' : 'running',
    createdAt: at(40),
    endedAt: done ? at(0) : null,
    timeoutSeconds: 120,
    network: 'lan',
    roles: [
      role({
        name: 'server',
        order: 0,
        placement: 'hub-sandbox',
        state: done ? 'stopped' : 'ready',
        address: '127.0.0.1:7000',
        startedAt: at(38),
        readyAt: at(36),
        endedAt: done ? at(0) : null,
        reason: done ? 'Torn down when the run ended.' : null,
        logTail: 'listening on 7000\nplayer 1 joined\n',
      }),
      role({
        name: 'client-a',
        order: 1,
        placement: 'hub-sandbox',
        state: done ? 'exited' : 'ready',
        startedAt: at(35),
        readyAt: at(35),
        endedAt: done ? at(2) : null,
        exitCode: done ? 0 : null,
        logTail: 'joined lobby 1\n',
      }),
      role({
        name: 'client-b',
        order: 1,
        placement: 'worker-direct',
        machineId: 'vega',
        machineName: 'vega',
        state: step === 0 ? 'starting' : done ? 'exited' : 'ready',
        startedAt: at(34),
        readyAt: step === 0 ? null : at(20),
        endedAt: done ? at(1) : null,
        exitCode: done ? 0 : null,
        logTail: 'SERVER_ADDR is not set: playing offline\n',
      }),
    ],
    edges: [
      {
        consumer: 'client-a',
        provider: 'server',
        variable: 'SERVER_ADDR',
        reachable: true,
        via: 'loopback',
        why: null,
      },
      {
        consumer: 'client-b',
        provider: 'server',
        variable: 'SERVER_ADDR',
        reachable: false,
        via: null,
        why: 'A sandbox reaches nothing outside itself in lan mode; choose the run network.',
      },
    ],
    artifacts: done
      ? [
          { id: 'server:server.log', role: 'server', path: 'server.log', sizeBytes: 812, reason: null },
          { id: 'client-b:trace.json', role: 'client-b', path: 'trace.json', sizeBytes: null, reason: 'not found' },
        ]
      : [],
    events: [
      { at: at(38), role: 'server', kind: 'started', text: 'node server.js' },
      { at: at(36), role: 'server', kind: 'ready', text: 'Ready.' },
      {
        at: at(34),
        role: 'client-b',
        kind: 'unreachable',
        text: 'server cannot be reached from here: A sandbox reaches nothing outside itself in lan mode; choose the run network. SERVER_ADDR is not set.',
      },
      ...(done ? [{ at: at(0), role: null, kind: 'teardown' as const, text: 'Torn down: 3 role hosts closed.' }] : []),
    ],
  };
}

const TIMED_OUT: Run = {
  id: 'run-old-0002',
  projectId: MOCK_RUN_PROJECT,
  sessionId: 'session-1',
  name: 'soak',
  state: 'timed_out',
  createdAt: at(3600),
  endedAt: at(3540),
  timeoutSeconds: 60,
  roles: [
    role({
      name: 'server',
      order: 0,
      placement: 'hub-sandbox',
      state: 'stopped',
      address: 'server:7000',
      startedAt: at(3598),
      readyAt: at(3597),
      endedAt: at(3540),
      reason: 'Torn down at the timeout.',
    }),
    role({
      name: 'client',
      order: 1,
      placement: 'hub-sandbox',
      state: 'stopped',
      startedAt: at(3596),
      readyAt: at(3596),
      endedAt: at(3540),
      reason: 'Torn down at the timeout.',
    }),
  ],
  network: 'run',
  edges: [
    { consumer: 'client', provider: 'server', variable: 'SERVER_ADDR', reachable: true, via: 'run-network', why: null },
  ],
  artifacts: [],
  events: [{ at: at(3540), role: null, kind: 'timeout', text: 'Timed out after 60 s.' }],
};

/** A session's forks and replays (A5.13): the populated session has two turns of tool steps, one fork and one replay. */
export const MOCK_LINEAGE_SESSION = SAMPLE_SESSION_ID;

const LINEAGE: CodeSessionLineage = {
  sessionId: MOCK_LINEAGE_SESSION,
  steps: [
    { turnId: 'turn-a1', turnNumber: 1, stepIndex: 1, tool: 'read_file', effect: null },
    { turnId: 'turn-a1', turnNumber: 1, stepIndex: 2, tool: 'edit_file', effect: 'edit' },
    { turnId: 'turn-a1', turnNumber: 1, stepIndex: 3, tool: 'run_command', effect: 'execute' },
    { turnId: 'turn-a2', turnNumber: 2, stepIndex: 1, tool: 'edit_file', effect: 'edit' },
  ],
  parent: null,
  children: [
    {
      sessionId: 'session-fork-1',
      sourceSessionId: MOCK_LINEAGE_SESSION,
      kind: 'fork',
      title: 'Fix the parser (fork)',
      fromTurnId: 'turn-a1',
      fromStepIndex: 2,
      modelId: null,
      matched: null,
      createdAt: at(1800),
    },
    {
      sessionId: 'session-replay-1',
      sourceSessionId: MOCK_LINEAGE_SESSION,
      kind: 'replay',
      title: 'Fix the parser (replay with Echo)',
      fromTurnId: null,
      fromStepIndex: null,
      modelId: 'fake/echo',
      matched: { exact: 3, sameTool: 0, unmatched: 0 },
      createdAt: at(900),
    },
  ],
  models: [
    { id: 'fake/echo', name: 'Echo (test)' },
    { id: 'fake/think', name: 'Think (test)' },
  ],
};

const FORKED: CodeSessionFork = {
  sessionId: 'session-fork-2',
  title: 'Fix the parser (fork)',
  mode: 'acceptEdits',
  lowered: false,
  turns: 1,
  steps: 2,
};

const REPLAYED: CodeReplay = {
  sessionId: 'session-replay-2',
  sourceSessionId: MOCK_LINEAGE_SESSION,
  matched: { exact: 3, sameTool: 0, unmatched: 0 },
  stoppedAt: null,
  title: 'Fix the parser (replay with Echo)',
  modelId: 'fake/echo',
  writesAnswered: 2,
  steps: 2,
};

export function createRunsMocks() {
  return {
    listRuns: {
      populated: { runs: [liveRunAt(0), TIMED_OUT] },
      empty: { runs: [] },
      error: apiError('unavailable', 'Runs are temporarily unavailable.', 'mock-req-list-runs', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<RunsList>,
    startRun: {
      success: liveRunAt(0),
      error: apiError('validation', 'At least one role must finish by itself.', 'mock-req-start-run', false),
    } satisfies MockMutationVariants<Run>,
    getRun: {
      populated: liveRunAt(0),
      empty: liveRunAt(0),
      error: apiError('not_found', 'No such run.', 'mock-req-get-run', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<Run>,
    stopRun: {
      success: { ...liveRunAt(2), state: 'stopped' },
      error: apiError('not_found', 'No such run.', 'mock-req-stop-run', false),
    } satisfies MockMutationVariants<Run>,
    getRunArtifact: {
      populated: {
        artifact: { id: 'server:server.log', role: 'server', path: 'server.log', sizeBytes: 812, reason: null },
        content: 'listening on 7000\nplayer 1 joined\nplayer 2 joined\n',
        truncated: false,
      },
      empty: {
        artifact: { id: 'server:server.log', role: 'server', path: 'server.log', sizeBytes: 0, reason: null },
        content: '',
        truncated: false,
      },
      error: apiError('not_found', 'No such artifact.', 'mock-req-get-run-artifact', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<RunArtifactContent>,
    // Test matrices (A4.5): their own file.
    ...createMatrixMocks(),
    getCodeSessionLineage: {
      populated: LINEAGE,
      empty: { ...LINEAGE, steps: [], children: [] },
      error: apiError('not_found', 'The session does not exist.', 'mock-req-lineage', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CodeSessionLineage>,
    forkCodeSession: {
      success: FORKED,
      error: apiError('conflict', 'no_step', 'mock-req-fork', false),
    } satisfies MockMutationVariants<CodeSessionFork>,
    replayCodeSession: {
      success: REPLAYED,
      error: apiError('not_found', 'The session does not exist.', 'mock-req-replay', false),
    } satisfies MockMutationVariants<CodeReplay>,
    // @gen:mock-variants
  };
}
