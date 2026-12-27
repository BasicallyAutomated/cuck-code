/**
 * Evaluations and learned routing (A4b.10; docs/design/DESIGN.md › Further ideas › Filling gaps 9, Long-horizon ›
 * Additions 10, Choosing the model for each job › Moving back down). Shown on Lab › Models beside the chains.
 *
 *   evaluations  a versioned suite of standard coding and automation tasks, each with a check, re-run for a model
 *                when a person asks: "Evaluate these models" (the ones that joined the chains or the ladder or moved
 *                in them since they were last evaluated, `pending`) or "Run now". A chain or ladder save never runs it
 *                by itself unless the server's EVALUATIONS_AUTO_RUN is on (`autoRun`), and "Restore the default"
 *                never does. A model scoring below the trusted score is HELD: it is left off the routing ladder until
 *                a person who manages the organisation accepts it.
 *   learned      what each ladder entry (or model) has managed per task kind, from task outcomes (a verifier passed
 *                or failed, a person accepted or undid the work) and the ledger's cost of those tasks. A kind with no
 *                tasks is a gap, never 0%. The next task of a kind with evidence starts at its learned entry.
 *
 * Reading: anyone in the organisation (cost only for those who manage it). Running, accepting: `org.manage`.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type { ModelTier } from './models.ts';

export type EvaluationTrigger = 'chain-changed' | 'ladder-changed' | 'catalogue-changed' | 'new-model' | 'manual';
export type EvaluationRunState = 'running' | 'done' | 'failed';
export type EvaluatedModelStatus = 'trusted' | 'held';
export type RoutingOutcomeKind = 'verifier-passed' | 'verifier-failed' | 'accepted' | 'undone';

export interface EvaluationTaskInfo {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
}

export interface EvaluationTaskResult {
  readonly taskId: string;
  readonly kind: string;
  readonly passed: boolean;
  /** The check's own words ("2 of 3 checks passed"), never the model's answer. */
  readonly detail: string;
}

export interface EvaluationRun {
  readonly id: Id;
  readonly modelId: string;
  readonly suiteVersion: string;
  readonly trigger: EvaluationTrigger;
  readonly state: EvaluationRunState;
  readonly passed: number;
  readonly total: number;
  /** passed / total once done; null while running or when it failed to run. */
  readonly score: number | null;
  /** The trusted score it was held to; null: no trusted model to compare with (the suite's floor applied). */
  readonly baseline: number | null;
  readonly verdict: EvaluatedModelStatus | null;
  readonly startedAt: IsoTimestamp;
  readonly finishedAt: IsoTimestamp | null;
  readonly error: string | null;
  readonly results: readonly EvaluationTaskResult[];
}

export interface EvaluatedModel {
  readonly modelId: string;
  readonly tier: ModelTier | null;
  readonly status: EvaluatedModelStatus;
  readonly score: number;
  readonly baseline: number | null;
  readonly suiteVersion: string;
  /** True when a person accepted it after it was held. */
  readonly accepted: boolean;
  readonly updatedAt: IsoTimestamp;
}

export interface ModelEvaluations {
  readonly suiteVersion: string;
  readonly tasks: readonly EvaluationTaskInfo[];
  /** The floor a model needs when no trusted model of its tier exists. */
  readonly floor: number;
  readonly models: readonly EvaluatedModel[];
  /** Newest first, at most 50. */
  readonly runs: readonly EvaluationRun[];
  /** Whether the reader may run the suite and accept a held model. */
  readonly canManage: boolean;
  /**
   * The models whose place in the chains or the ladder changed since they were last evaluated (or never were), less
   * any being evaluated now: what "Evaluate these models" runs.
   */
  readonly pending: readonly string[];
  /** Model calls one model's run makes (one per task): `pending.length × callsPerModel` is the estimate shown first. */
  readonly callsPerModel: number;
  /** Whether a chain or ladder save runs the suite by itself (the server's EVALUATIONS_AUTO_RUN; off by default). */
  readonly autoRun: boolean;
}

export interface RunModelEvaluationsRequest {
  /** One model; absent: every model in the chains and the ladder. */
  readonly modelId?: string;
  /** true: only the `pending` models ("Evaluate these models"; 409 `conflict` when there are none). Not with modelId. */
  readonly changed?: boolean;
}

/** A model id holds a slash (`anthropic/claude-sonnet-5-5`), so it travels in the body, never the path. */
export interface AcceptEvaluatedModelRequest {
  readonly modelId: string;
}

/** One subject (a ladder entry, else a model) on one task kind. */
export interface RoutingStatsCell {
  readonly subject: string;
  readonly modelId: string;
  readonly entryId: string | null;
  readonly taskKind: string;
  readonly tasks: number;
  readonly successes: number;
  readonly failures: number;
  readonly rate: number;
  /** Priced spend of those tasks; null when none was priced or the reader may not see cost. */
  readonly costUsd: number | null;
  readonly unpricedTasks: number;
}

/** Where the next task of a kind starts, and why; `entryId` null: no evidence yet, the router decides. */
export interface RoutingStart {
  readonly taskKind: string;
  readonly entryId: string | null;
  readonly reason: string;
}

export interface RoutingStats {
  readonly cells: readonly RoutingStatsCell[];
  readonly starts: readonly RoutingStart[];
  /** Models left off the ladder until a person accepts them. */
  readonly held: readonly string[];
  readonly minTasks: number;
  readonly threshold: number;
  /** False when the reader may not see cost (every `costUsd` is then null). */
  readonly costShown: boolean;
}

export interface RoutingStatsQuery {
  /** One task kind; absent: every kind seen. */
  readonly taskKind?: string;
}

// @gen:types

export const evaluationsApi = defineApi({
  endpoints: {
    listModelEvaluations: endpoint.get('/v1/models/evaluations').returns<ModelEvaluations>(),
    /**
     * Queues the suite (409 `conflict` when a run for that model is already going, or `changed` and nothing moved);
     * `org.manage`. The only way the suite starts while the server's EVALUATIONS_AUTO_RUN is off.
     */
    runModelEvaluations: endpoint
      .post('/v1/models/evaluations/run')
      .body<RunModelEvaluationsRequest>()
      .returns<ModelEvaluations>(),
    /** Trusts a held model (it is routed again); `org.manage`. */
    acceptEvaluatedModel: endpoint
      .post('/v1/models/evaluations/accept')
      .body<AcceptEvaluatedModelRequest>()
      .returns<ModelEvaluations>(),
    getRoutingStats: endpoint.get('/v1/models/routing-stats').query<RoutingStatsQuery>().returns<RoutingStats>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** The suite, each model's standing and the newest runs. */
    listModelEvaluations: (options?: RequestOptions) => request('listModelEvaluations', {}, options),
    runModelEvaluations: (body: RunModelEvaluationsRequest, options?: RequestOptions) =>
      request('runModelEvaluations', { body }, options),
    acceptEvaluatedModel: (body: AcceptEvaluatedModelRequest, options?: RequestOptions) =>
      request('acceptEvaluatedModel', { body }, options),
    /** Success rates per ladder entry and task kind, and where the next task of each kind starts. */
    getRoutingStats: (query: RoutingStatsQuery, options?: RequestOptions) =>
      request('getRoutingStats', { query }, options),
    // @gen:client
  }),
});
