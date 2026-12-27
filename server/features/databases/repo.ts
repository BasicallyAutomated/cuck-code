/**
 * The databases module's tables (./migrations/0001_databases.sql): an organisation's databases and deployments, and
 * their many-to-many links to projects. No secret lives in them (a credential is named, never held).
 */
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';

export type DatabaseEngine = 'sqlite' | 'postgres';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type DatabasesTables = {
  linked_databases: {
    id: string;
    org_id: string;
    name: string;
    engine: DatabaseEngine;
    file_path: string | null;
    machine_id: string | null;
    machine_folder: string | null;
    credential_name: string | null;
    credential_owner: string | null;
    notes: string;
    created_by: string | null;
    created_at: Date;
    updated_at: Date;
  };
  project_databases: { project_id: string; database_id: string; linked_by: string | null; linked_at: Date };
  linked_deployments: {
    id: string;
    org_id: string;
    target_id: string;
    url: string | null;
    notes: string;
    created_by: string | null;
    created_at: Date;
    updated_at: Date;
  };
  project_deployments: { project_id: string; deployment_id: string; linked_by: string | null; linked_at: Date };
  code_projects: { id: string; org_id: string | null; scope: string; kind: string; name: string };
  machines: { id: string; name: string };
  credentials: { id: string; user_id: string; name: string; type: string };
};

export type DatabasesDb = Kysely<CoreTables & DatabasesTables>;
export const databasesDb = (db: Kysely<CoreTables>): DatabasesDb => db.$extendTables<DatabasesTables>();

export type DatabaseRow = DatabasesTables['linked_databases'];
export type DeploymentRow = DatabasesTables['linked_deployments'];

/** A database as the module answers it: its row, the projects it serves. Never a secret. */
export interface DatabaseRecord {
  readonly id: string;
  readonly orgId: string;
  readonly name: string;
  readonly engine: DatabaseEngine;
  /** SQLite: the file on this engine's machine. */
  readonly filePath: string | null;
  /** PostgreSQL: the paired machine `psql` runs on. */
  readonly machineId: string | null;
  /** PostgreSQL: the folder on that machine `psql` runs in (one of its worker's --root folders). */
  readonly machineFolder: string | null;
  /** PostgreSQL: the credential (by name) holding the connection, and whose store it is in. */
  readonly credentialName: string | null;
  readonly credentialOwnerId: string | null;
  readonly notes: string;
  readonly projectIds: readonly string[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** A deployment: one of the deploy desk's targets, as an organisation knows it. */
export interface DeploymentRecord {
  readonly id: string;
  readonly orgId: string;
  readonly targetId: string;
  readonly url: string | null;
  readonly notes: string;
  readonly projectIds: readonly string[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export function databaseRecord(row: DatabaseRow, projectIds: readonly string[]): DatabaseRecord {
  return {
    id: row.id,
    orgId: row.org_id,
    name: row.name,
    engine: row.engine,
    filePath: row.file_path,
    machineId: row.machine_id,
    machineFolder: row.machine_folder,
    credentialName: row.credential_name,
    credentialOwnerId: row.credential_owner,
    notes: row.notes,
    projectIds,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

export function deploymentRecord(row: DeploymentRow, projectIds: readonly string[]): DeploymentRecord {
  return {
    id: row.id,
    orgId: row.org_id,
    targetId: row.target_id,
    url: row.url,
    notes: row.notes,
    projectIds,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}
