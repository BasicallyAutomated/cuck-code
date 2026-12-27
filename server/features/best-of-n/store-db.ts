/**
 * Best-of-N's database store (A5.9; ./migrations/0001_best_of_n.sql): a run row and one row per attempt, read and
 * written in the caller's transaction on the app's SQLite file (L.13). Every write of a run is a compare-and-swap on
 * `version`, attempts upserted with it in one transaction; an insert that would make a second open run of the same
 * task is refused by the schema (`open_task`). (The migration's comments still call this file ./store-pg.ts: a
 * migration's text is its checksum, so it is never edited.)
 */
import type { Kysely, Selectable } from 'kysely';
import type { BestOfNAttemptStatus, BestOfNReason, BestOfNRunStatus } from '../../../src/api/contract/best-of-n.ts';
import type { PermissionMode } from '../../../src/api/contract/agent-parts.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { isUniqueViolation } from '../../core/db/errors.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { BestOfNError, type Attempt, type AttemptVerdict, type BestOfNRun, type BestOfNStore } from './types.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type BestOfNTables = {
  best_of_n_runs: {
    id: string;
    org_id: string;
    project_id: string;
    owner_id: string;
    task_id: string;
    task_title: string;
    task_instructions: string;
    reason: BestOfNReason;
    base: string;
    mode: PermissionMode;
    opened_by: string | null;
    status: BestOfNRunStatus;
    picked_attempt_id: string | null;
    picked_by: string | null;
    picked_at: Date | null;
    cap_usd: string | number;
    max_attempts: number;
    cleanup_at: Date | null;
    cleaned_at: Date | null;
    created_at: Date;
    version: number;
  };
  best_of_n_attempts: {
    id: string;
    run_id: string;
    org_id: string;
    project_id: string;
    position: number;
    label: string;
    model: string | null;
    instructions: string;
    lane_id: string;
    branch: string;
    session_id: string | null;
    status: BestOfNAttemptStatus;
    spent_usd: string | number;
    verdict: string | null;
    finished_at: Date | null;
  };
};

type RunRow = Selectable<BestOfNTables['best_of_n_runs']>;
type AttemptRow = Selectable<BestOfNTables['best_of_n_attempts']>;

export const bestOfNDb = (db: Kysely<CoreTables>) => db.$extendTables<BestOfNTables>();

/** Whose tenant transaction the store runs in: the caller's person and organisation. */
export interface BestOfNScope {
  readonly userId: string;
  readonly orgId: string;
}

const date = (ms: number | null): Date | null => (ms === null ? null : new Date(ms));
const ms = (at: Date | null): number | null => (at === null ? null : at.getTime());

function verdictOf(raw: unknown): AttemptVerdict | null {
  if (raw === null || raw === undefined) return null;
  const value = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Partial<AttemptVerdict>;
  return {
    agrees: value.agrees === true,
    reasons: Array.isArray(value.reasons) ? value.reasons.filter((r): r is string => typeof r === 'string') : [],
    commit: typeof value.commit === 'string' ? value.commit : '',
    at: typeof value.at === 'number' ? value.at : 0,
  };
}

const attemptOf = (row: AttemptRow): Attempt => ({
  id: row.id,
  approach: { label: row.label, model: row.model, instructions: row.instructions },
  laneId: row.lane_id,
  branch: row.branch,
  sessionId: row.session_id,
  status: row.status,
  spentUsd: Number(row.spent_usd),
  verdict: verdictOf(row.verdict),
  finishedAt: ms(row.finished_at),
});

const runOf = (row: RunRow, attempts: readonly AttemptRow[]): BestOfNRun => ({
  id: row.id,
  projectId: row.project_id,
  task: { id: row.task_id, title: row.task_title, instructions: row.task_instructions },
  reason: row.reason,
  base: row.base,
  mode: row.mode,
  openedBy: row.opened_by,
  attempts: [...attempts].sort((a, b) => a.position - b.position).map(attemptOf),
  status: row.status,
  pickedAttemptId: row.picked_attempt_id,
  pickedBy: row.picked_by,
  pickedAt: ms(row.picked_at),
  capUsd: Number(row.cap_usd),
  maxAttempts: row.max_attempts,
  cleanupAt: ms(row.cleanup_at),
  cleanedAt: ms(row.cleaned_at),
  createdAt: row.created_at.getTime(),
  version: row.version,
});

const runColumns = (run: BestOfNRun) => ({
  status: run.status,
  picked_attempt_id: run.pickedAttemptId,
  picked_by: run.pickedBy,
  picked_at: date(run.pickedAt),
  cleanup_at: date(run.cleanupAt),
  cleaned_at: date(run.cleanedAt),
});

const attemptColumns = (attempt: Attempt) => ({
  session_id: attempt.sessionId,
  status: attempt.status,
  spent_usd: attempt.spentUsd,
  verdict: attempt.verdict === null ? null : JSON.stringify(attempt.verdict),
  finished_at: date(attempt.finishedAt),
});

/** The one-open-run-per-task index (`open_task`) refused the insert: SQLite names its columns, and only it has these. */
const isOpenTaskConflict = (error: unknown): boolean =>
  isUniqueViolation(error, ['best_of_n_runs.org_id', 'best_of_n_runs.project_id', 'best_of_n_runs.task_id']);

export class DbBestOfNStore implements BestOfNStore {
  readonly #db: AppServices['db'];
  readonly #scope: BestOfNScope;

  constructor(services: Pick<AppServices, 'db'>, scope: BestOfNScope) {
    this.#db = services.db;
    this.#scope = scope;
  }

  #tx<R>(fn: (db: ReturnType<typeof bestOfNDb>) => Promise<R>): Promise<R> {
    return withTenant(this.#db, this.#scope, (trx) => fn(bestOfNDb(trx)));
  }

  async #upsertAttempts(db: ReturnType<typeof bestOfNDb>, run: BestOfNRun): Promise<void> {
    for (const [index, attempt] of run.attempts.entries()) {
      await db
        .insertInto('best_of_n_attempts')
        .values({
          id: attempt.id,
          run_id: run.id,
          org_id: this.#scope.orgId,
          project_id: run.projectId,
          position: index + 1,
          label: attempt.approach.label,
          model: attempt.approach.model,
          instructions: attempt.approach.instructions,
          lane_id: attempt.laneId,
          branch: attempt.branch,
          ...attemptColumns(attempt),
        })
        .onConflict((conflict) => conflict.column('id').doUpdateSet(attemptColumns(attempt)))
        .execute();
    }
  }

  async insert(run: BestOfNRun): Promise<void> {
    try {
      await this.#tx(async (db) => {
        await db
          .insertInto('best_of_n_runs')
          .values({
            id: run.id,
            org_id: this.#scope.orgId,
            project_id: run.projectId,
            owner_id: this.#scope.userId,
            task_id: run.task.id,
            task_title: run.task.title,
            task_instructions: run.task.instructions,
            reason: run.reason,
            base: run.base,
            mode: run.mode,
            opened_by: run.openedBy,
            cap_usd: run.capUsd,
            max_attempts: run.maxAttempts,
            created_at: new Date(run.createdAt),
            version: run.version,
            ...runColumns(run),
          })
          .execute();
        await this.#upsertAttempts(db, run);
      });
    } catch (error) {
      if (isOpenTaskConflict(error)) throw new BestOfNError('open', 'this task already has an open best-of-n run');
      throw error;
    }
  }

  get(runId: string): Promise<BestOfNRun | null> {
    return this.#tx(async (db) => {
      const row = await db.selectFrom('best_of_n_runs').selectAll().where('id', '=', runId).executeTakeFirst();
      if (row === undefined) return null;
      const attempts = await db.selectFrom('best_of_n_attempts').selectAll().where('run_id', '=', runId).execute();
      return runOf(row, attempts);
    });
  }

  listByProject(projectId: string): Promise<readonly BestOfNRun[]> {
    return this.#tx(async (db) => {
      const rows = await db
        .selectFrom('best_of_n_runs')
        .selectAll()
        .where('project_id', '=', projectId)
        .orderBy('created_at')
        .execute();
      if (rows.length === 0) return [];
      const attempts = await db
        .selectFrom('best_of_n_attempts')
        .selectAll()
        .where(
          'run_id',
          'in',
          rows.map((row) => row.id),
        )
        .execute();
      return rows.map((row) =>
        runOf(
          row,
          attempts.filter((attempt) => attempt.run_id === row.id),
        ),
      );
    });
  }

  replace(run: BestOfNRun, expected: number): Promise<boolean> {
    return this.#tx(async (db) => {
      const updated = await db
        .updateTable('best_of_n_runs')
        .set({ ...runColumns(run), version: expected + 1 })
        .where('id', '=', run.id)
        .where('version', '=', expected)
        .executeTakeFirst();
      if (Number(updated.numUpdatedRows) !== 1) return false;
      await this.#upsertAttempts(db, run);
      return true;
    });
  }
}
