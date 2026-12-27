/**
 * One evaluation job (`evaluations.run`, queued by ./trigger.ts): in the asking person's tenant, find the models whose
 * place in the chains or the ladder changed since they were last evaluated (or that a person asked for), claim each
 * with a `running` run, run the suite for it outside any transaction (./runner.ts), then write its verdict against the
 * trusted score (./service.ts `finishRun`). A model with a run already going is skipped, never run twice at once.
 */
import { randomUUID } from 'node:crypto';
import type { ModelPort } from '@cuckcode/agent-runtime';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import type { CanPay } from './model.ts';
import { changedModels, effortOf, type Placement } from './decide.ts';
import { evaluationsDb, type EvalTrigger, type EvalVerdict } from './repo.ts';
import { runSuite, type EvalSandboxPort } from './runner.ts';
import { currentPlacements, finishRun, runningModels, storedStandings, type Decisions } from './service.ts';
import type { EvalSuite } from './suite.ts';
import type { EvaluationJobPayload } from './trigger.ts';

export { STALE_RUN_MS } from './service.ts';

export interface EvalJobDeps {
  /** Whether anything the person may bill serves the model; a model nothing can pay for gets a failed run, no calls. */
  readonly canPay: CanPay;
  readonly model: (owner: { readonly userId: string; readonly orgId: string }) => ModelPort;
  readonly sandboxes: EvalSandboxPort;
  readonly suite: EvalSuite;
  readonly decide?: Decisions;
  readonly changed?: typeof changedModels;
  readonly signal?: AbortSignal;
}

export interface JobOutcome {
  readonly modelId: string;
  readonly trigger: EvalTrigger;
  readonly verdict: EvalVerdict | null;
  readonly runId: string;
}

interface Claimed {
  readonly modelId: string;
  readonly trigger: EvalTrigger;
  readonly placement: Placement;
  readonly runId: string;
}

export function parsePayload(payload: unknown): EvaluationJobPayload | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const record = payload as Readonly<Record<string, unknown>>;
  const { orgId, userId, force } = record;
  if (typeof orgId !== 'string' || typeof userId !== 'string') return null;
  const list = Array.isArray(force) ? force.filter((value): value is string => typeof value === 'string') : undefined;
  return list === undefined ? { orgId, userId } : { orgId, userId, force: list };
}

export async function runEvaluationJob(
  services: AppServices,
  payload: EvaluationJobPayload,
  deps: EvalJobDeps,
): Promise<readonly JobOutcome[]> {
  const owner = { userId: payload.userId, orgId: payload.orgId };
  const signal = deps.signal ?? new AbortController().signal;
  const claimed = await withTenant(services.db, owner, async (db) => {
    const table = evaluationsDb(db);
    const placements = await currentPlacements(db);
    const stored = await storedStandings(db);
    const busy = await runningModels(db, services.now());
    const wanted = new Map(
      (deps.changed ?? changedModels)(placements, stored, deps.suite.version).map((row) => [row.modelId, row.trigger]),
    );
    for (const modelId of payload.force ?? []) if (placements.has(modelId)) wanted.set(modelId, 'manual');
    const out: Claimed[] = [];
    for (const [modelId, trigger] of wanted) {
      const placement = placements.get(modelId);
      if (placement === undefined || busy.has(modelId)) continue;
      const runId = randomUUID();
      const payable = await deps.canPay(db, owner, modelId);
      await table
        .insertInto('eval_runs')
        .values({
          id: runId,
          org_id: payload.orgId,
          model_id: modelId,
          suite_version: deps.suite.version,
          trigger,
          state: payable ? 'running' : 'failed',
          passed: 0,
          total: deps.suite.tasks.length,
          score: null,
          baseline: null,
          verdict: null,
          requested_by: payload.userId,
          started_at: services.now(),
          finished_at: payable ? null : services.now(),
          error: payable ? null : 'no account you may bill serves this model',
        })
        .execute();
      if (payable) out.push({ modelId, trigger, placement, runId });
    }
    return out;
  });

  const outcomes: JobOutcome[] = [];
  for (const claim of claimed) {
    try {
      const result = await runSuite({
        suite: deps.suite,
        subject: { modelId: claim.modelId, effort: effortOf(claim.placement) },
        model: deps.model(owner),
        sandboxes: deps.sandboxes,
        runId: claim.runId,
        signal,
      });
      const verdict = await withTenant(services.db, owner, (db) =>
        finishRun(
          db,
          {
            orgId: payload.orgId,
            runId: claim.runId,
            modelId: claim.modelId,
            placement: claim.placement,
            result,
            now: services.now(),
          },
          deps.decide,
        ),
      );
      outcomes.push({ modelId: claim.modelId, trigger: claim.trigger, verdict, runId: claim.runId });
    } catch (error) {
      await withTenant(services.db, owner, (db) =>
        evaluationsDb(db)
          .updateTable('eval_runs')
          .set({
            state: 'failed',
            finished_at: services.now(),
            error: error instanceof Error ? error.message.slice(0, 500) : 'the run failed',
          })
          .where('id', '=', claim.runId)
          .execute(),
      );
      outcomes.push({ modelId: claim.modelId, trigger: claim.trigger, verdict: null, runId: claim.runId });
    }
  }
  return outcomes;
}
