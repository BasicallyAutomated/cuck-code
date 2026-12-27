/**
 * Stub data for evaluations and learned routing (A4b.10). ALL evaluations mock data lives here. `populated`: Sonnet
 * trusted at 5 of 5, a manual-tier GLM held at 2 of 5 (below Sonnet's trusted score), their two runs, and learned
 * rates for two ladder entries on two task kinds (one with enough evidence to start `feature` tasks on sonnet-medium),
 * and Opus moved in a chain since its last evaluation (`pending`, what "Evaluate these models" offers; saves do not run
 * the suite by themselves). `empty`: no run yet and no outcome yet.
 */
import type { EvaluationRun, EvaluationTaskInfo, ModelEvaluations, RoutingStats } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const minutes = (n: number) => new Date(MOCK_EPOCH_MS - n * 60_000).toISOString();
const LOADING = { delayMs: 1_600 } as const;
const unavailable = (requestId: string) =>
  apiError('unavailable', 'Evaluations are temporarily unavailable.', requestId, true);

/** What the mock answers for a model that is unknown or not held (the server's `not_found`). */
export const evaluationErrors = {
  heldNotFound: apiError('not_found', 'A held model by that id does not exist.', 'mock-req-accept', false),
};

export const MOCK_SONNET = 'anthropic/claude-sonnet-5-5';
export const MOCK_GLM = 'fireworks/glm-5p3';

export const MOCK_EVAL_TASKS: readonly EvaluationTaskInfo[] = [
  { id: 'rename-export', kind: 'mechanical', title: 'Rename an exported function' },
  { id: 'fix-off-by-one', kind: 'feature', title: 'Fix an off-by-one' },
  { id: 'validate-email', kind: 'feature', title: 'Add a validation' },
  { id: 'slugify', kind: 'tests', title: 'Make the tests pass' },
  { id: 'nightly-schedule', kind: 'automation', title: 'Write an automation' },
];

const results = (passing: readonly string[]): EvaluationRun['results'] =>
  MOCK_EVAL_TASKS.map((task) => ({
    taskId: task.id,
    kind: task.kind,
    passed: passing.includes(task.id),
    detail: passing.includes(task.id) ? '2 of 2 checks passed' : '1 of 2 checks passed',
  }));

const run = (
  id: string,
  modelId: string,
  passing: readonly string[],
  verdict: 'trusted' | 'held',
  at: number,
): EvaluationRun => ({
  id,
  modelId,
  suiteVersion: 'v1',
  trigger: verdict === 'held' ? 'chain-changed' : 'new-model',
  state: 'done',
  passed: passing.length,
  total: MOCK_EVAL_TASKS.length,
  score: passing.length / MOCK_EVAL_TASKS.length,
  baseline: verdict === 'held' ? 1 : null,
  verdict,
  startedAt: minutes(at + 3),
  finishedAt: minutes(at),
  error: null,
  results: results(passing),
});

export const MOCK_EVALUATIONS: ModelEvaluations = {
  suiteVersion: 'v1',
  tasks: MOCK_EVAL_TASKS,
  floor: 0.6,
  models: [
    {
      modelId: MOCK_GLM,
      tier: 'standard',
      status: 'held',
      score: 0.4,
      baseline: 1,
      suiteVersion: 'v1',
      accepted: false,
      updatedAt: minutes(5),
    },
    {
      modelId: MOCK_SONNET,
      tier: 'standard',
      status: 'trusted',
      score: 1,
      baseline: null,
      suiteVersion: 'v1',
      accepted: false,
      updatedAt: minutes(60),
    },
  ],
  runs: [
    run('2b0f8c1e-0d5a-4f7e-9a51-6e9a1f3c2d10', MOCK_GLM, ['rename-export', 'slugify'], 'held', 5),
    run(
      '7d1e2f3a-4b5c-4d6e-8f70-81a2b3c4d5e6',
      MOCK_SONNET,
      MOCK_EVAL_TASKS.map((task) => task.id),
      'trusted',
      60,
    ),
  ],
  canManage: true,
  pending: ['anthropic/claude-opus-5-5'],
  callsPerModel: MOCK_EVAL_TASKS.length,
  autoRun: false,
};

export const MOCK_ROUTING_STATS: RoutingStats = {
  cells: [
    {
      subject: 'haiku-low',
      modelId: 'anthropic/claude-haiku-5-5',
      entryId: 'haiku-low',
      taskKind: 'explore',
      tasks: 12,
      successes: 11,
      failures: 1,
      rate: 11 / 12,
      costUsd: 0.09,
      unpricedTasks: 0,
    },
    {
      subject: 'haiku-low',
      modelId: 'anthropic/claude-haiku-5-5',
      entryId: 'haiku-low',
      taskKind: 'feature',
      tasks: 4,
      successes: 1,
      failures: 3,
      rate: 0.25,
      costUsd: 0.05,
      unpricedTasks: 0,
    },
    {
      subject: 'sonnet-medium',
      modelId: MOCK_SONNET,
      entryId: 'sonnet-medium',
      taskKind: 'feature',
      tasks: 9,
      successes: 8,
      failures: 1,
      rate: 8 / 9,
      costUsd: 1.42,
      unpricedTasks: 1,
    },
  ],
  starts: [
    { taskKind: 'explore', entryId: 'haiku-low', reason: 'learned: haiku-low passed 92% of 12 explore tasks' },
    { taskKind: 'feature', entryId: 'sonnet-medium', reason: 'learned: sonnet-medium passed 89% of 9 feature tasks' },
  ],
  held: [MOCK_GLM],
  minTasks: 3,
  threshold: 0.8,
  costShown: true,
};

const EMPTY_EVALUATIONS: ModelEvaluations = { ...MOCK_EVALUATIONS, models: [], runs: [], pending: [] };
const EMPTY_STATS: RoutingStats = { ...MOCK_ROUTING_STATS, cells: [], starts: [], held: [] };

export function createEvaluationsMocks() {
  return {
    listModelEvaluations: {
      populated: MOCK_EVALUATIONS,
      empty: EMPTY_EVALUATIONS,
      error: unavailable('mock-req-list-model-evaluations'),
      loading: LOADING,
    } satisfies MockVariants<ModelEvaluations>,
    runModelEvaluations: {
      success: MOCK_EVALUATIONS,
      error: unavailable('mock-req-run-model-evaluations'),
    } satisfies MockMutationVariants<ModelEvaluations>,
    acceptEvaluatedModel: {
      success: MOCK_EVALUATIONS,
      error: unavailable('mock-req-accept-evaluated-model'),
    } satisfies MockMutationVariants<ModelEvaluations>,
    getRoutingStats: {
      populated: MOCK_ROUTING_STATS,
      empty: EMPTY_STATS,
      error: unavailable('mock-req-get-routing-stats'),
      loading: LOADING,
    } satisfies MockVariants<RoutingStats>,
  };
}
