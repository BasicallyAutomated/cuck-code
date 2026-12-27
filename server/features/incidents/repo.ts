/** The incidents' tables (./migrations/0001_code_incidents.sql) and the handle the service queries them through. */
import type { Generated, Kysely } from 'kysely';
import type { CodeIncidentSeverity, CodeIncidentSource, CodeIncidentStatus } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { CodeProjectTables } from '../code/projects-repo.ts';

export type TrailAction = 'opened' | 'alert' | 'rollback' | 'rollback_refused' | 'resolved' | 'runner_update';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type IncidentTables = {
  code_incidents: {
    id: Generated<string>;
    job_id: string;
    project_id: string | null;
    target_id: string;
    target_name: string;
    source: CodeIncidentSource;
    severity: CodeIncidentSeverity;
    title: string;
    detail: string;
    status: CodeIncidentStatus;
    version: string;
    previous_version: string | null;
    job_status: string;
    reversible: boolean;
    /** jsonb: a string array. */
    not_reversible_because: Generated<unknown>;
    snapshot_path: string | null;
    approval_id: string;
    accepted_by: string;
    opened_at: Date;
    updated_at: Date;
  };
  code_incident_trail: {
    id: Generated<string>;
    incident_id: string;
    at: Date;
    actor: string;
    action: TrailAction;
    detail: string;
  };
};

export type IncidentsDb = Kysely<CoreTables & CodeProjectTables & IncidentTables>;
export const incidentsDb = (db: Kysely<CoreTables>): IncidentsDb =>
  db.$extendTables<CodeProjectTables & IncidentTables>();
