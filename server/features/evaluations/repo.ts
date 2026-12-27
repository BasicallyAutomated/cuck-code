/** Evaluations' tables (./migrations/0001_evaluations.sql) and their typed handle. */
import type { RoutingOutcome } from '@cuckcode/model-routing';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';

export type EvalTrigger = 'chain-changed' | 'ladder-changed' | 'catalogue-changed' | 'new-model' | 'manual';
export type EvalVerdict = 'trusted' | 'held';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type EvaluationTables = {
  eval_runs: {
    id: string;
    org_id: string;
    model_id: string;
    suite_version: string;
    trigger: EvalTrigger;
    state: 'running' | 'done' | 'failed';
    passed: number;
    total: number;
    score: string | null;
    baseline: string | null;
    verdict: EvalVerdict | null;
    requested_by: string | null;
    started_at: Date;
    finished_at: Date | null;
    error: string | null;
  };
  eval_results: {
    run_id: string;
    org_id: string;
    task_id: string;
    task_kind: string;
    passed: boolean;
    detail: string;
  };
  eval_models: {
    org_id: string;
    model_id: string;
    status: EvalVerdict;
    score: string;
    baseline: string | null;
    suite_version: string;
    placement: string;
    run_id: string | null;
    accepted_by: string | null;
    updated_at: Date;
  };
  routing_outcomes: {
    id: string;
    org_id: string;
    task_id: string;
    session_id: string | null;
    model_id: string;
    entry_id: string | null;
    task_kind: string;
    outcome: RoutingOutcome;
    created_at: Date;
  };
};

export type EvaluationsDb = Kysely<CoreTables & EvaluationTables>;
export const evaluationsDb = (db: Kysely<CoreTables>): EvaluationsDb => db.$extendTables<EvaluationTables>();

/** A numeric column as a number (the old hosted database answers numerics as strings). */
export const num = (value: string | null): number | null => (value === null ? null : Number(value));
