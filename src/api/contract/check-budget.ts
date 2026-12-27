/**
 * The check budget (A2b.16; DESIGN § Harness ideas, § The supervisor, § Choosing the model, § Subagents you can see,
 * § Planning mode): every extra AI check an agent's work can get is a switch with its MEASURED cost.
 *
 *  - Presets Full, Balanced (the default) and Conservative, set per project, per session or per workflow; the most
 *    specific level wins, switch by switch.
 *  - A check planner picks each task's checks by risk (tripwires, size, files touched, earlier failures) and writes
 *    why on the crew card. It never skips a check that a line's proof or a risky action (a push, a deploy, Full access)
 *    requires.
 *  - Spend per check kind is read from the cost ledger; a kind with no price is named, never shown as 0.
 *  - A check that never caught anything in a project is SUGGESTED off. Only a person's accept switches it off.
 *
 * The kinds and presets mirror packages/agent-runtime/src/checks (tests/unit/check-budget pins the two together).
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export type CheckKind =
  'reviewer' | 'verifierDepth' | 'mutation' | 'ladderReview' | 'planCritic' | 'research' | 'supervisor';
export type CheckPreset = 'full' | 'balanced' | 'conservative';
export type CheckSwitch = 'on' | 'off' | 'auto';
export type CheckScope = 'project' | 'session' | 'workflow';
/** Where a resolved value came from: a level, the chosen preset's own value, or the default. */
export type CheckSource = CheckScope | 'preset' | 'default';
export type CheckRiskLevel = 'low' | 'medium' | 'high';

export interface CheckBudgetLevelView {
  readonly scope: CheckScope;
  readonly scopeId: string;
  readonly preset: CheckPreset | null;
  readonly switches: Partial<Readonly<Record<CheckKind, CheckSwitch>>>;
  readonly updatedAt: IsoTimestamp;
}

export interface CheckSwitchView {
  readonly kind: CheckKind;
  readonly value: CheckSwitch;
  readonly from: CheckSource;
}

export interface CheckKindSpendView {
  readonly kind: CheckKind;
  readonly calls: number;
  /** The priced calls' sum; null when none has a price (a floor when `unpricedCalls` > 0). Never 0 for unknown. */
  readonly costUsd: number | null;
  readonly unpricedCalls: number;
  /** The models (or reasons) with no price. */
  readonly unpriced: readonly string[];
  readonly costPerCallUsd: number | null;
  /** False when the project has no ledger row for the kind yet. */
  readonly measured: boolean;
  /** Runs recorded, and how many caught something. */
  readonly runs: number;
  readonly caught: number;
}

export interface CheckSuggestionView {
  readonly kind: CheckKind;
  readonly runs: number;
}

export interface CheckBudgetView {
  readonly projectId: Id;
  readonly preset: CheckPreset;
  readonly presetFrom: CheckSource;
  readonly switches: readonly CheckSwitchView[];
  readonly levels: {
    readonly project: CheckBudgetLevelView | null;
    readonly session: CheckBudgetLevelView | null;
    readonly workflow: CheckBudgetLevelView | null;
  };
  readonly spend: readonly CheckKindSpendView[];
  /** Waiting for a person: nothing is switched off until they accept. */
  readonly suggestions: readonly CheckSuggestionView[];
  /** The ledger window spend and runs are counted over. */
  readonly windowDays: number;
  readonly canChange: boolean;
  readonly generatedAt: IsoTimestamp;
}

export interface CheckBudgetQuery {
  readonly sessionId?: string;
  readonly workflowId?: string;
}

export interface SetCheckBudgetLevelRequest {
  readonly scope: CheckScope;
  /** The session or workflow id; ignored for the project's own level. */
  readonly scopeId?: string;
  /** Null clears the level's preset (it then follows the less specific levels). */
  readonly preset: CheckPreset | null;
  readonly switches: Partial<Readonly<Record<CheckKind, CheckSwitch>>>;
}

export interface DecideCheckSuggestionRequest {
  readonly decision: 'accept' | 'dismiss';
}

export type CheckDecisionCause =
  'switch_on' | 'switch_off' | 'auto_risk' | 'auto_low_risk' | 'required_action' | 'required_proof' | 'nothing_to_test';

export interface PlannedCheckView {
  readonly kind: CheckKind;
  readonly run: boolean;
  readonly required: boolean;
  readonly cause: CheckDecisionCause;
  readonly requiredBy: string | null;
}

export interface CheckRiskReasonView {
  readonly code: string;
  readonly detail: string;
  readonly level: CheckRiskLevel;
}

/** One task's plan, as the crew card shows it. */
export interface CheckPlanView {
  readonly sessionId: string;
  readonly subagentId: string | null;
  readonly taskId: string;
  readonly preset: CheckPreset;
  readonly risk: CheckRiskLevel;
  readonly reasons: readonly CheckRiskReasonView[];
  readonly checks: readonly PlannedCheckView[];
  /** The same plan in one plain line (logs, the AI tool). */
  readonly summary: string;
  readonly createdAt: IsoTimestamp;
}

export interface CheckPlanList {
  readonly data: readonly CheckPlanView[];
}

export interface CheckPlansQuery {
  readonly sessionId: string;
}

// @gen:types

export const checkBudgetApi = defineApi({
  endpoints: {
    getCheckBudget: endpoint
      .get('/v1/code/projects/:projectId/check-budget')
      .query<CheckBudgetQuery>()
      .returns<CheckBudgetView>(),
    setCheckBudgetLevel: endpoint
      .put('/v1/code/projects/:projectId/check-budget/levels')
      .body<SetCheckBudgetLevelRequest>()
      .returns<CheckBudgetView>(),
    decideCheckSuggestion: endpoint
      .post('/v1/code/projects/:projectId/check-budget/suggestions/:kind')
      .body<DecideCheckSuggestionRequest>()
      .returns<CheckBudgetView>(),
    listCheckPlans: endpoint
      .get('/v1/code/projects/:projectId/check-budget/plans')
      .query<CheckPlansQuery>()
      .returns<CheckPlanList>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** The project's check budget: the resolved switches, each level, spend per check kind and the suggestions. */
    getCheckBudget: (projectId: Id, query: CheckBudgetQuery, options?: RequestOptions) =>
      request('getCheckBudget', { path: { projectId }, query }, options),
    /** Sets a project's, session's or workflow's preset and switches. */
    setCheckBudgetLevel: (projectId: Id, body: SetCheckBudgetLevelRequest, options?: RequestOptions) =>
      request('setCheckBudgetLevel', { path: { projectId }, body }, options),
    /** Accepts (switches the check off for the project) or dismisses a suggestion. */
    decideCheckSuggestion: (
      projectId: Id,
      kind: CheckKind,
      body: DecideCheckSuggestionRequest,
      options?: RequestOptions,
    ) => request('decideCheckSuggestion', { path: { projectId, kind }, body }, options),
    /** The check plans of a session's tasks (the crew card's "why"). */
    listCheckPlans: (projectId: Id, query: CheckPlansQuery, options?: RequestOptions) =>
      request('listCheckPlans', { path: { projectId }, query }, options),
    // @gen:client
  }),
});
