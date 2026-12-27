/** The definition-of-done tables (./migrations/0001_done_definitions.sql) and the handle the service uses. */
import type { ColumnType, Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { CodeProjectTables } from '../code/projects-repo.ts';

/** A jsonb column: written as JSON text, read back parsed (checked by the service before use). */
type Json = ColumnType<unknown, string, string>;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type DoneTables = {
  code_done_definitions: {
    project_id: string;
    version: number;
    checks: Json;
    required: Json;
    mutation: Json;
    source: 'person' | 'prover';
    updated_by: string | null;
    updated_at: Date;
  };
  code_done_proposals: {
    project_id: string;
    checks: Json;
    required: Json;
    mutation: Json;
    unproven: Json;
    proposed_by: string | null;
    proposed_at: Date;
  };
  code_done_verdicts: {
    id: string;
    project_id: string;
    task_id: string;
    session_id: string | null;
    definition_version: number | null;
    results: Json;
    mutation: ColumnType<unknown, string | null, string | null>;
    agrees: boolean;
    at: Date;
  };
};

export type DoneDb = Kysely<CoreTables & CodeProjectTables & DoneTables>;
export const doneDb = (db: Kysely<CoreTables>): DoneDb => db.$extendTables<CodeProjectTables & DoneTables>();
