/** The backups' tables (./migrations/0001_code_backups.sql) and the handle the service queries them through. */
import type { Generated, Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { CodeProjectTables } from '../code/projects-repo.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type BackupTables = {
  code_backup_settings: {
    id: number;
    retention_days: number;
    updated_by: string | null;
    updated_at: Date;
  };
  code_backup_runs: {
    run_date: string;
    started_at: Date;
    finished_at: Date | null;
    projects: Generated<number>;
    ok: Generated<number>;
    failed: Generated<number>;
    skipped: Generated<number>;
  };
  code_backup_projects: {
    project_id: string;
    state: 'ok' | 'failed' | 'skipped';
    last_run_at: Date;
    last_success_at: Date | null;
    detail: string | null;
    restore_result: Generated<'match' | 'drifted' | 'unreadable' | 'not-run'>;
    restore_checked_at: Date | null;
    restore_detail: string | null;
  };
  code_backup_bundles: {
    project_id: string;
    id: string;
    created_at: Date;
    /** bigint: the driver answers a string. */
    size_bytes: number | string;
    ref_count: number;
  };
};

export type BackupsDb = Kysely<CoreTables & CodeProjectTables & BackupTables>;
export const backupsDb = (db: Kysely<CoreTables>): BackupsDb => db.$extendTables<CodeProjectTables & BackupTables>();
