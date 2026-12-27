/**
 * Stub data for the check budget (A2b.16): ALL of its mock data lives here, keyed by endpoint id. The populated view
 * is a Balanced project whose session turned research off: measured spend for four kinds, one kind whose model has no
 * price (named, never 0), two kinds not measured yet, and one switch-off suggestion waiting for a person. Timestamps
 * are fixed relative to MOCK_EPOCH_MS.
 */
import type { CheckBudgetView, CheckPlanList, CheckPlanView } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * 60_000).toISOString();

export const MOCK_CHECK_PROJECT = 'project-ui';
export const MOCK_CHECK_SESSION = 'session-budget';

const spend = (
  kind: CheckBudgetView['spend'][number]['kind'],
  calls: number,
  costUsd: number | null,
  runs: number,
  caught: number,
  unpriced: readonly string[] = [],
): CheckBudgetView['spend'][number] => ({
  kind,
  calls,
  costUsd,
  unpricedCalls: unpriced.length === 0 ? 0 : calls,
  unpriced,
  costPerCallUsd: costUsd === null || calls === 0 ? null : Math.round((costUsd / calls) * 1e6) / 1e6,
  measured: calls > 0,
  runs,
  caught,
});

export function generateCheckBudget(): CheckBudgetView {
  return {
    projectId: MOCK_CHECK_PROJECT,
    preset: 'balanced',
    presetFrom: 'project',
    switches: [
      { kind: 'reviewer', value: 'on', from: 'preset' },
      { kind: 'verifierDepth', value: 'auto', from: 'preset' },
      { kind: 'mutation', value: 'auto', from: 'preset' },
      { kind: 'ladderReview', value: 'auto', from: 'preset' },
      { kind: 'planCritic', value: 'on', from: 'preset' },
      { kind: 'research', value: 'off', from: 'session' },
      { kind: 'supervisor', value: 'on', from: 'preset' },
    ],
    levels: {
      project: { scope: 'project', scopeId: MOCK_CHECK_PROJECT, preset: 'balanced', switches: {}, updatedAt: at(600) },
      session: {
        scope: 'session',
        scopeId: MOCK_CHECK_SESSION,
        preset: null,
        switches: { research: 'off' },
        updatedAt: at(30),
      },
      workflow: null,
    },
    spend: [
      spend('reviewer', 212, 0.4128, 212, 9),
      spend('verifierDepth', 18, 0.2711, 18, 3),
      spend('mutation', 0, null, 0, 0),
      spend('ladderReview', 0, null, 0, 0),
      spend('planCritic', 7, 0.3442, 7, 2),
      spend('research', 4, null, 4, 0, ['no price for open-model-x']),
      spend('supervisor', 64, 0.0512, 31, 0),
    ],
    suggestions: [{ kind: 'supervisor', runs: 31 }],
    windowDays: 30,
    canChange: true,
    generatedAt: at(0),
  };
}

export function generateCheckPlans(): CheckPlanView[] {
  return [
    {
      sessionId: MOCK_CHECK_SESSION,
      subagentId: 'subagent-coder',
      taskId: 'task-sink',
      preset: 'balanced',
      risk: 'high',
      reasons: [{ code: 'tripwire', detail: 'single sink for ledger rows', level: 'high' }],
      checks: [
        { kind: 'reviewer', run: true, required: false, cause: 'switch_on', requiredBy: null },
        { kind: 'verifierDepth', run: true, required: false, cause: 'auto_risk', requiredBy: null },
        { kind: 'mutation', run: true, required: false, cause: 'auto_risk', requiredBy: null },
        { kind: 'ladderReview', run: true, required: false, cause: 'auto_risk', requiredBy: null },
        { kind: 'planCritic', run: true, required: false, cause: 'switch_on', requiredBy: null },
        { kind: 'research', run: false, required: false, cause: 'switch_off', requiredBy: null },
        { kind: 'supervisor', run: true, required: false, cause: 'switch_on', requiredBy: null },
      ],
      summary: 'balanced · high risk (tripwire single sink for ledger rows) · skips research',
      createdAt: at(12),
    },
    {
      sessionId: MOCK_CHECK_SESSION,
      subagentId: 'subagent-docs',
      taskId: 'task-docs',
      preset: 'balanced',
      risk: 'low',
      reasons: [{ code: 'small_change', detail: '1:4', level: 'low' }],
      checks: [
        { kind: 'reviewer', run: true, required: false, cause: 'switch_on', requiredBy: null },
        { kind: 'verifierDepth', run: false, required: false, cause: 'auto_low_risk', requiredBy: null },
        { kind: 'mutation', run: false, required: false, cause: 'nothing_to_test', requiredBy: null },
        { kind: 'ladderReview', run: false, required: false, cause: 'auto_low_risk', requiredBy: null },
        { kind: 'planCritic', run: true, required: false, cause: 'switch_on', requiredBy: null },
        { kind: 'research', run: false, required: false, cause: 'switch_off', requiredBy: null },
        { kind: 'supervisor', run: true, required: false, cause: 'switch_on', requiredBy: null },
      ],
      summary: 'balanced · low risk (small change 1:4) · skips verifierDepth, mutation, ladderReview, research',
      createdAt: at(5),
    },
  ];
}

export function createCheckBudgetMocks() {
  const view = generateCheckBudget();
  const empty: CheckBudgetView = {
    ...view,
    presetFrom: 'default',
    switches: view.switches.map((entry) => ({
      ...entry,
      from: 'preset' as const,
      value: entry.kind === 'research' ? 'auto' : entry.value,
    })),
    levels: { project: null, session: null, workflow: null },
    spend: view.spend.map((entry) => ({
      ...entry,
      calls: 0,
      costUsd: null,
      unpricedCalls: 0,
      unpriced: [],
      costPerCallUsd: null,
      measured: false,
      runs: 0,
      caught: 0,
    })),
    suggestions: [],
  };
  const plans: CheckPlanList = { data: generateCheckPlans() };
  const failure = apiError(
    'unavailable',
    'The check budget is temporarily unavailable.',
    'mock-req-check-budget',
    true,
  );
  return {
    getCheckBudget: {
      populated: view,
      empty,
      error: failure,
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CheckBudgetView>,
    setCheckBudgetLevel: {
      success: view,
      error: apiError('forbidden', 'You can open this project but not change it.', 'mock-req-check-budget-set', false),
    } satisfies MockMutationVariants<CheckBudgetView>,
    decideCheckSuggestion: {
      success: view,
      error: apiError('not_found', 'That suggestion is no longer open.', 'mock-req-check-budget-decide', false),
    } satisfies MockMutationVariants<CheckBudgetView>,
    listCheckPlans: {
      populated: plans,
      empty: { data: [] },
      error: failure,
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CheckPlanList>,
  };
}
