/** The project-folders tables (./migrations/0001_project_folders.sql, 0002_project_folder_settings.sql) and the handle the service queries them through. */
import type { Generated, Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type ProjectFolderTables = {
  project_folder_settings: {
    project_id: string;
    scratch_retention_days: Generated<number>;
    updated_at: Generated<Date>;
    /** Local mode's grant to write outside the project folder (0002). */
    outside_writes: Generated<boolean>;
    /** The project's folder relative to the projects root, or null for the default (0002). */
    folder: string | null;
    /** A Scratch project (P.20, 0002). */
    scratch: Generated<boolean>;
  };
  project_folder_outside_writers: {
    project_id: string;
    user_id: string;
    granted_by: string | null;
    granted_at: Generated<Date>;
  };
  project_folder_writes: {
    id: Generated<string>;
    project_id: string;
    session_id: string;
    user_id: string;
    tool: string;
    path: string;
    reason: string | null;
    outcome: 'written' | 'failed' | 'refused_no_permission' | 'refused_no_reason';
    at: Date;
  };
  project_folder_strays: {
    id: Generated<string>;
    project_id: string;
    session_id: string;
    user_id: string;
    machine: Generated<string>;
    path: string;
    via: 'watch' | 'declared';
    reason: string | null;
    size_bytes: Generated<number>;
    seen_at: Date;
    resolution: 'moved' | 'deleted' | 'gone' | null;
    resolved_to: string | null;
    resolved_at: Date | null;
  };
};

export type ProjectFoldersDb = Kysely<CoreTables & ProjectFolderTables>;
export const foldersDb = (db: Kysely<CoreTables>): ProjectFoldersDb => db.$extendTables<ProjectFolderTables>();

/** The default scratch retention, for a project with no settings row (one created after the migration). */
export const DEFAULT_RETENTION_DAYS = 7;
