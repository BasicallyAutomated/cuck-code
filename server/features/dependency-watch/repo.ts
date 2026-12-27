/** The dependency watch's table (./migrations/0001_dependency_watch.sql) and its contract view. */
import type { ColumnType, Kysely, Selectable } from 'kysely';
import type { CodeDependencyChange, CodeDependencyOffer } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { SchedulesTables } from '../schedules/repo.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type DependencyWatchTables = {
  code_dependency_offers: {
    id: string;
    user_id: string;
    project_id: string;
    plan_key: string;
    branch: string;
    state: 'offered' | 'held';
    changes: ColumnType<readonly CodeDependencyChange[] | string, string, string>;
    message: string | null;
    definition_version: number | null;
    created_at: Date;
  };
};

export type DependencyWatchDb = Kysely<CoreTables & DependencyWatchTables & SchedulesTables>;
export type OfferRow = Selectable<DependencyWatchTables['code_dependency_offers']>;

export const dependencyWatchDb = (db: Kysely<CoreTables>): DependencyWatchDb =>
  db.$extendTables<DependencyWatchTables & SchedulesTables>();

export const offerView = (row: OfferRow): CodeDependencyOffer => ({
  id: row.id,
  projectId: row.project_id,
  branch: row.branch,
  state: row.state,
  changes: typeof row.changes === 'string' ? (JSON.parse(row.changes) as CodeDependencyChange[]) : row.changes,
  message: row.message,
  definitionVersion: row.definition_version,
  createdAt: row.created_at.toISOString(),
});
