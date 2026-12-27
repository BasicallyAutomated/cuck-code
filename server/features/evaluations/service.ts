/**
 * Evaluations' reads and decisions in a person's tenant: what the organisation's chains and ladder route to, which
 * models are held, the routing ladder without them, the standing list, accepting a held model, and finishing a run
 * (its verdict against the trusted score). The run itself is ./job.ts; the pure rules are ./decide.ts.
 */
import {
  catalogueOf,
  defaultChains,
  usableCatalogue,
  withoutHeld,
  type Chain,
  type Ladder,
  type Tier,
} from '@cuckcode/model-routing';
import type { Kysely } from 'kysely';
import type {
  AcceptEvaluatedModelRequest,
  EvaluatedModel,
  EvaluationRun,
  ModelEvaluations,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { conflict, forbidden, notFound, validation } from '../../core/errors.ts';
import { MANAGE_PERMISSION } from '../accounts/context.ts';
import { loadLadder } from '../models/ladder.ts';
import { loadChains } from '../models/chains.ts';
import {
  changedModels,
  placementKey,
  placementsOf,
  SUITE_FLOOR,
  verdictOf,
  type Placement,
  type StoredStanding,
} from './decide.ts';
import { evaluationsDb, num, type EvalVerdict } from './repo.ts';
import type { SuiteResult } from './runner.ts';
import { STANDARD_SUITE, type EvalSuite } from './suite.ts';
import { requestEvaluation } from './trigger.ts';

const LISTED_RUNS = 50;

/** A `running` run older than this is treated as dead (its process went away). */
export const STALE_RUN_MS = 30 * 60_000;

/** What the list says besides the rows: whether saves run the suite by themselves (`EVALUATIONS_AUTO_RUN`). */
export interface EvaluationsView {
  readonly autoRun: boolean;
  readonly now: Date;
  readonly suite?: EvalSuite;
}

export const canManage = (principal: Principal): boolean => principal.org?.permissions.has(MANAGE_PERMISSION) ?? false;

export function orgOf(principal: Principal): string {
  const org = principal.org;
  if (org === null) throw validation('Pick an organisation first.');
  return org.id;
}

/**
 * The chains that apply (the organisation's own, else each job's default over the models the vendors still list), as
 * routing chains. Who pays is not a placement question, so the defaults here assume every vendor could.
 */
export async function effectiveChains(db: Kysely<CoreTables>): Promise<Chain[]> {
  const own = await loadChains(db);
  const key = (chain: Chain): string => `${chain.role}\u0000${chain.featureKey ?? ''}`;
  const owned = new Set(own.map(key));
  const defaults = defaultChains({ models: [...usableCatalogue().values()] }).filter((chain) => !owned.has(key(chain)));
  return [...own, ...defaults];
}

/** Where every routed model sits now. */
export async function currentPlacements(db: Kysely<CoreTables>): Promise<Map<string, Placement>> {
  const { ladder } = await loadLadder(db);
  return placementsOf(ladder, await effectiveChains(db), catalogueOf());
}

/** Each evaluated model's placement and suite at its last evaluation. */
export async function storedStandings(db: Kysely<CoreTables>): Promise<Map<string, StoredStanding>> {
  const rows = await evaluationsDb(db)
    .selectFrom('eval_models')
    .select(['model_id', 'placement', 'suite_version'])
    .execute();
  return new Map(rows.map((row) => [row.model_id, { placement: row.placement, suiteVersion: row.suite_version }]));
}

/** The models with a run going now (a `running` run older than STALE_RUN_MS is dead and does not count). */
export async function runningModels(db: Kysely<CoreTables>, now: Date): Promise<ReadonlySet<string>> {
  const rows = await evaluationsDb(db)
    .selectFrom('eval_runs')
    .select('model_id')
    .where('state', '=', 'running')
    .where('started_at', '>', new Date(now.getTime() - STALE_RUN_MS))
    .execute();
  return new Set(rows.map((row) => row.model_id));
}

/**
 * The models "Evaluate these models" would run: those whose place in the chains or the ladder changed since they were
 * last evaluated (or never were, or on an older suite), less any with a run going now. What the job without `force`
 * runs.
 */
export async function pendingModels(db: Kysely<CoreTables>, now: Date, suite: EvalSuite): Promise<string[]> {
  const busy = await runningModels(db, now);
  return changedModels(await currentPlacements(db), await storedStandings(db), suite.version)
    .map((row) => row.modelId)
    .filter((modelId) => !busy.has(modelId));
}

/** The models an evaluation holds back (row-level security: this organisation's). */
export async function heldModels(db: Kysely<CoreTables>): Promise<ReadonlySet<string>> {
  const rows = await evaluationsDb(db)
    .selectFrom('eval_models')
    .select('model_id')
    .where('status', '=', 'held')
    .execute();
  return new Set(rows.map((row) => row.model_id));
}

/**
 * The ladder the router may use: the organisation's list without held models. What a session's routing reads once
 * this is wired into server/features/sessions/ladder.ts (`ladderConfigFor`).
 */
export async function routingLadder(
  db: Kysely<CoreTables>,
  filter: typeof withoutHeld = withoutHeld,
): Promise<{ readonly ladder: Ladder; readonly held: ReadonlySet<string> }> {
  const { ladder } = await loadLadder(db);
  const held = await heldModels(db);
  return { ladder: filter(ladder, held), held };
}

function runView(
  row: {
    id: string;
    model_id: string;
    suite_version: string;
    trigger: EvaluationRun['trigger'];
    state: EvaluationRun['state'];
    passed: number;
    total: number;
    score: string | null;
    baseline: string | null;
    verdict: EvalVerdict | null;
    started_at: Date;
    finished_at: Date | null;
    error: string | null;
  },
  results: EvaluationRun['results'],
): EvaluationRun {
  return {
    id: row.id,
    modelId: row.model_id,
    suiteVersion: row.suite_version,
    trigger: row.trigger,
    state: row.state,
    passed: row.passed,
    total: row.total,
    score: num(row.score),
    baseline: num(row.baseline),
    verdict: row.verdict,
    startedAt: row.started_at.toISOString(),
    finishedAt: row.finished_at?.toISOString() ?? null,
    error: row.error,
    results,
  };
}

export async function listEvaluations(
  db: Kysely<CoreTables>,
  principal: Principal,
  view: EvaluationsView,
): Promise<ModelEvaluations> {
  orgOf(principal);
  const suite = view.suite ?? STANDARD_SUITE;
  const pending = await pendingModels(db, view.now, suite);
  const table = evaluationsDb(db);
  const catalogue = catalogueOf();
  const models = await table.selectFrom('eval_models').selectAll().orderBy('model_id').execute();
  const runs = await table
    .selectFrom('eval_runs')
    .selectAll()
    .orderBy('started_at', 'desc')
    .orderBy('id', 'desc')
    .limit(LISTED_RUNS)
    .execute();
  const results =
    runs.length === 0
      ? []
      : await table
          .selectFrom('eval_results')
          .selectAll()
          .where(
            'run_id',
            'in',
            runs.map((run) => run.id),
          )
          .orderBy('task_id')
          .execute();
  return {
    suiteVersion: suite.version,
    tasks: suite.tasks.map((task) => ({ id: task.id, kind: task.kind, title: task.title })),
    floor: SUITE_FLOOR,
    models: models.map((row): EvaluatedModel => ({
      modelId: row.model_id,
      tier: catalogue.get(row.model_id)?.tier ?? null,
      status: row.status,
      score: Number(row.score),
      baseline: num(row.baseline),
      suiteVersion: row.suite_version,
      accepted: row.accepted_by !== null,
      updatedAt: row.updated_at.toISOString(),
    })),
    runs: runs.map((run) =>
      runView(
        run,
        results
          .filter((result) => result.run_id === run.id)
          .map((result) => ({
            taskId: result.task_id,
            kind: result.task_kind,
            passed: result.passed,
            detail: result.detail,
          })),
      ),
    ),
    canManage: canManage(principal),
    pending,
    // One model call per task (./runner.ts `answerOf`): the estimate shown before "Evaluate these models" runs.
    callsPerModel: suite.tasks.length,
    autoRun: view.autoRun,
  };
}

export async function acceptModel(
  db: Kysely<CoreTables>,
  principal: Principal,
  view: EvaluationsView,
  body: AcceptEvaluatedModelRequest,
): Promise<ModelEvaluations> {
  const { now } = view;
  if (!canManage(principal)) throw forbidden('Only an organisation manager may accept a held model.');
  const updated = await evaluationsDb(db)
    .updateTable('eval_models')
    .set({ status: 'trusted', accepted_by: principal.userId, updated_at: now })
    .where('model_id', '=', body.modelId)
    .where('status', '=', 'held')
    .executeTakeFirst();
  if (Number(updated.numUpdatedRows) === 0) throw notFound('A held model by that id');
  return listEvaluations(db, principal, view);
}

/**
 * A person's "Run now" (one model in the chains or the ladder, or every one) or "Evaluate these models" (`changed`:
 * only the models whose place changed, the list's `pending`). Queued; the list answers at once. This and
 * `EVALUATIONS_AUTO_RUN` are the only ways the suite starts: a chain or ladder save alone never does.
 */
export async function requestRun(
  db: Kysely<CoreTables>,
  principal: Principal,
  view: EvaluationsView,
  body: { readonly modelId?: string | undefined; readonly changed?: boolean | undefined },
): Promise<ModelEvaluations> {
  const orgId = orgOf(principal);
  if (!canManage(principal)) throw forbidden('Only an organisation manager may run the evaluations.');
  if (body.changed === true) {
    if (body.modelId !== undefined) throw validation('Name one model, or ask for the changed ones, not both.');
    const pending = await pendingModels(db, view.now, view.suite ?? STANDARD_SUITE);
    if (pending.length === 0) throw conflict('No model has moved since it was last evaluated.');
    // No `force`: the job runs exactly the models whose place changed, each under its own trigger.
    await requestEvaluation(db, { orgId, userId: principal.userId });
    return listEvaluations(db, principal, view);
  }
  const placements = await currentPlacements(db);
  const models = body.modelId === undefined ? [...placements.keys()] : [body.modelId];
  if (body.modelId !== undefined && !placements.has(body.modelId))
    throw notFound('That model in the chains or the ladder');
  const running = await evaluationsDb(db)
    .selectFrom('eval_runs')
    .select('model_id')
    .where('state', '=', 'running')
    .where('model_id', 'in', models.length === 0 ? [''] : models)
    .execute();
  if (body.modelId !== undefined && running.length > 0) throw conflict('That model is being evaluated now.');
  await requestEvaluation(db, { orgId, userId: principal.userId, force: models });
  return listEvaluations(db, principal, view);
}

/** The trusted scores a new score is compared with. */
async function trustedScores(db: Kysely<CoreTables>) {
  const catalogue = catalogueOf();
  const rows = await evaluationsDb(db)
    .selectFrom('eval_models')
    .select(['model_id', 'score', 'suite_version'])
    .where('status', '=', 'trusted')
    .execute();
  return rows.map((row) => ({
    modelId: row.model_id,
    tier: catalogue.get(row.model_id)?.tier ?? null,
    score: Number(row.score),
    suiteVersion: row.suite_version,
  }));
}

export interface Decisions {
  readonly verdictOf: typeof verdictOf;
}

/** Writes a finished run: its results, its verdict against the trusted score, and the model's standing. */
export async function finishRun(
  db: Kysely<CoreTables>,
  input: {
    readonly orgId: string;
    readonly runId: string;
    readonly modelId: string;
    readonly placement: Placement;
    readonly result: SuiteResult;
    readonly now: Date;
  },
  decide: Decisions = { verdictOf },
): Promise<EvalVerdict> {
  const table = evaluationsDb(db);
  const { result, modelId, orgId } = input;
  const tier: Tier | null = catalogueOf().get(modelId)?.tier ?? null;
  const { verdict, baseline } = decide.verdictOf(
    modelId,
    tier,
    result.score,
    await trustedScores(db),
    result.suiteVersion,
  );
  if (result.results.length > 0)
    await table
      .insertInto('eval_results')
      .values(
        result.results.map((row) => ({
          run_id: input.runId,
          org_id: orgId,
          task_id: row.taskId,
          task_kind: row.kind,
          passed: row.passed,
          detail: row.detail.slice(0, 500),
        })),
      )
      .execute();
  await table
    .updateTable('eval_runs')
    .set({
      state: 'done',
      passed: result.passed,
      total: result.total,
      score: String(result.score),
      baseline: baseline === null ? null : String(baseline),
      verdict,
      finished_at: input.now,
    })
    .where('id', '=', input.runId)
    .execute();
  const standing = {
    status: verdict,
    score: String(result.score),
    baseline: baseline === null ? null : String(baseline),
    suite_version: result.suiteVersion,
    placement: placementKey(input.placement),
    run_id: input.runId,
    accepted_by: null,
    updated_at: input.now,
  };
  await table
    .insertInto('eval_models')
    .values({ org_id: orgId, model_id: modelId, ...standing })
    .onConflict((conflict) => conflict.columns(['org_id', 'model_id']).doUpdateSet(standing))
    .execute();
  return verdict;
}
