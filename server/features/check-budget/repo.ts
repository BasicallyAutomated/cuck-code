/** The check budget's tables (./migrations/0001_check_budget.sql). */
import type { CheckKind, CheckPreset, CheckScope, CheckSwitch } from '@cuckcode/agent-runtime/checks';
import type { ColumnType, Kysely, Selectable } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { LedgerTables } from '../ledger/repo.ts';

type Json<T> = ColumnType<T, string, string>;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type CheckBudgetTables = {
  check_budget_levels: {
    org_id: string;
    project_id: string;
    scope: CheckScope;
    scope_id: string;
    preset: CheckPreset | null;
    switches: Json<Partial<Readonly<Record<CheckKind, CheckSwitch>>>>;
    updated_by: string | null;
    updated_at: Date;
  };
  check_budget_plans: {
    org_id: string;
    project_id: string;
    session_id: string;
    task_id: string;
    subagent_id: string | null;
    plan: Json<unknown>;
    summary: string;
    created_at: Date;
  };
  check_budget_runs: {
    id: string;
    org_id: string;
    project_id: string;
    kind: CheckKind;
    session_id: string | null;
    task_id: string | null;
    caught: boolean;
    required: boolean;
    at: Date;
  };
  check_budget_decisions: {
    org_id: string;
    project_id: string;
    kind: CheckKind;
    decision: 'accepted' | 'dismissed';
    runs: number;
    decided_by: string | null;
    decided_at: Date;
  };
};

export type CheckBudgetDb = Kysely<CoreTables & CheckBudgetTables & LedgerTables>;
export const checkBudgetDb = (db: Kysely<CoreTables>): CheckBudgetDb =>
  db.$extendTables<CheckBudgetTables & LedgerTables>();
export type LevelRow = Selectable<CheckBudgetTables['check_budget_levels']>;
export type PlanRow = Selectable<CheckBudgetTables['check_budget_plans']>;
