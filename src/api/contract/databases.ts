/**
 * Databases and deployments linked to projects (backlog database-viewer-and-project-db-linking, 2026-12-08;
 * server/features/databases). An organisation's databases and deployments, linked many-to-many to its projects, each
 * with free-text notes (quirks, procedures) that a linked project's chats are told at their start.
 *
 *  - A database is a SQLite file on the engine's machine (added by this app's admins only) or a PostgreSQL database
 *    reached through a paired machine (`psql` runs there). Its connection is a CREDENTIAL of the person who set it, by
 *    name (Settings › Credentials: a `secret` holding the URI, or an `env_set` of PG* variables): never in a row,
 *    never in an answer.
 *  - A deployment is one of the deploy desk's targets (`targetId`; the desk's settings name it), never a second model.
 *  - Who: the organisation's members see them (`projects.view`); its managers (`projects.manage`) and this app's admins
 *    add, change, link, browse and query them, and ask for a row change or a deployment's stop or restart. Another
 *    organisation's answer not found.
 *  - Reads are read-only by construction (a read-only open or transaction, and a guard that refuses anything but one
 *    SELECT, WITH, EXPLAIN, SHOW, VALUES or read PRAGMA). Writes are a fixed list (insert a row, update or delete one
 *    by its primary key), each filed as an approval card showing the exact statement and the rows it touches: nothing
 *    is written until the person presses Apply. A deployment's stop or restart is filed the same way.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export type DatabaseEngine = 'sqlite' | 'postgres';

/** A database the organisation linked. */
export interface LinkedDatabase {
  readonly id: Id;
  readonly name: string;
  readonly engine: DatabaseEngine;
  /** SQLite: the file's absolute path on the engine's machine; null for PostgreSQL. */
  readonly filePath: string | null;
  /** PostgreSQL: the paired machine `psql` runs on (null when that machine was removed). */
  readonly machineId: Id | null;
  /** PostgreSQL: the folder on that machine `psql` runs in (one of its worker's folders). */
  readonly machineFolder: string | null;
  /**
   * PostgreSQL: the credential holding the connection, by name (never its value). Link with a role that holds SELECT
   * grants only (and is no superuser, replication or pg_signal_backend / pg_read_server_files member): reads are
   * guarded and read-only, but the role is the only wall against functions that are no table writes, and anyone who
   * may run commands as the paired machine's user can read the password while a query runs.
   */
  readonly credentialName: string | null;
  /** Free text: the database's quirks and procedures (data). */
  readonly notes: string;
  /** The projects it serves, in the order they were linked. */
  readonly projectIds: readonly Id[];
  /** The asker may change, link, browse and query it and propose row changes (the organisation's managers). */
  readonly canManage: boolean;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
}

export interface LinkedDatabaseList {
  readonly databases: readonly LinkedDatabase[];
}

export interface CreateLinkedDatabaseRequest {
  readonly name: string;
  readonly engine: DatabaseEngine;
  /** SQLite: required. */
  readonly filePath?: string;
  /** PostgreSQL: required (a machine id from Machines). */
  readonly machineId?: Id;
  /** PostgreSQL: required (an absolute path the machine's worker allows). */
  readonly machineFolder?: string;
  /** PostgreSQL: required (one of the asker's credentials, by name). */
  readonly credentialName?: string;
  readonly notes?: string;
}

/** Any of the fields; the engine never changes. */
export interface UpdateLinkedDatabaseRequest {
  readonly name?: string;
  readonly filePath?: string;
  readonly machineId?: Id;
  readonly machineFolder?: string;
  readonly credentialName?: string;
  readonly notes?: string;
}

/** A deployment the organisation linked: one of the deploy desk's targets. */
export interface LinkedDeployment {
  readonly id: Id;
  readonly targetId: string;
  /** The desk's name for the target (its id when the desk no longer lists it). */
  readonly name: string;
  /** Where it answers (data), or null. */
  readonly url: string | null;
  readonly notes: string;
  readonly projectIds: readonly Id[];
  /** The deploy desk lists the target now: only then can it be stopped or restarted from here. */
  readonly onDesk: boolean;
  readonly canManage: boolean;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
}

/** A target the deploy desk offers (the choices when adding a deployment). */
export interface DeployTargetChoice {
  readonly id: string;
  readonly name: string;
  /** The organisation already lists it. */
  readonly linked: boolean;
}

export interface LinkedDeploymentList {
  readonly deployments: readonly LinkedDeployment[];
  readonly targets: readonly DeployTargetChoice[];
}

export interface CreateLinkedDeploymentRequest {
  readonly targetId: string;
  readonly url?: string | null;
  readonly notes?: string;
}

export interface UpdateLinkedDeploymentRequest {
  readonly url?: string | null;
  readonly notes?: string;
}

/** A project's linked databases and deployments (anyone who may open the project; what its chats are told). */
export interface ProjectResources {
  readonly databases: readonly LinkedDatabase[];
  readonly deployments: readonly LinkedDeployment[];
}

// ── Browsing ───────────────────────────────────────────────────────────────────────────────────────────────────

/** One value of a row: text, a number, a boolean or null (bytes and other types come as text). */
export type DatabaseCell = string | number | boolean | null;

export interface DatabaseColumn {
  readonly name: string;
  /** The declared type, as the engine names it (data). */
  readonly type: string;
  readonly nullable: boolean;
  /** Part of the primary key (an update or delete names the row by these). */
  readonly primaryKey: boolean;
}

export interface DatabaseTable {
  /** PostgreSQL: the schema (`public`); null for SQLite. */
  readonly schema: string | null;
  readonly name: string;
  readonly kind: 'table' | 'view';
  readonly columns: readonly DatabaseColumn[];
}

export interface DatabaseTableList {
  readonly tables: readonly DatabaseTable[];
}

/** A page of rows (a table's or a query's). */
export interface DatabaseRows {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly DatabaseCell[])[];
  readonly offset: number;
  readonly limit: number;
  /** More rows follow this page. */
  readonly hasMore: boolean;
  /** How long the read took. */
  readonly ms: number;
}

/** GET …/rows: a table's page (`schema` for PostgreSQL; default `public`). */
export interface DatabaseRowsQuery {
  readonly table: string;
  readonly schema?: string;
  readonly offset?: number;
  /** 1 to 500; default 100. */
  readonly limit?: number;
}

/** A read query: one SELECT, WITH, EXPLAIN, SHOW, VALUES or read PRAGMA; anything else is refused (`validation`). */
export interface RunDatabaseQueryRequest {
  readonly sql: string;
  /** 1 to 500; default 100. */
  readonly limit?: number;
}

// ── Changes (each an approval card) ────────────────────────────────────────────────────────────────────────────

export type DatabaseChangeOperation = 'insert' | 'update' | 'delete';

/**
 * A row change to propose: `insert` takes `values`; `update` takes `key` (every primary-key column) and `values`;
 * `delete` takes `key`. The row must exist (update, delete) and be the only one the key names.
 */
export interface ProposeDatabaseChangeRequest {
  readonly table: string;
  readonly schema?: string;
  readonly operation: DatabaseChangeOperation;
  readonly key?: Readonly<Record<string, DatabaseCell>>;
  readonly values?: Readonly<Record<string, DatabaseCell>>;
  /** Why (shown on the card). */
  readonly reason?: string;
}

/** What the card shows (its preview kind `database_change`) and the proposal answers. */
export interface DatabaseChangePreview {
  readonly database: string;
  readonly engine: DatabaseEngine;
  readonly table: string;
  readonly operation: DatabaseChangeOperation;
  /** The exact statement that runs on Apply, its values written in. */
  readonly statement: string;
  /** The row as it is now (update, delete); null for an insert. */
  readonly before: DatabaseRows | null;
  /** The values it writes (insert, update); null for a delete. */
  readonly values: Readonly<Record<string, DatabaseCell>> | null;
}

/** A filed change: it runs once the person presses Apply on the card (its approval). */
export interface DatabaseChangeProposal {
  readonly approvalId: Id;
  readonly preview: DatabaseChangePreview;
}

// ── Deployment control (each an approval card) ─────────────────────────────────────────────────────────────────

export type DeploymentAction = 'restart' | 'stop';

export interface ControlDeploymentRequest {
  readonly action: DeploymentAction;
  readonly reason?: string;
}

/** A filed stop or restart: it runs once the person presses its button on the card. */
export interface DeploymentControlProposal {
  readonly approvalId: Id;
  readonly action: DeploymentAction;
  readonly targetId: string;
}

// @gen:types

export const databasesApi = defineApi({
  endpoints: {
    listLinkedDatabases: endpoint.get('/v1/databases').returns<LinkedDatabaseList>(),
    createLinkedDatabase: endpoint.post('/v1/databases').body<CreateLinkedDatabaseRequest>().returns<LinkedDatabase>(),
    updateLinkedDatabase: endpoint
      .patch('/v1/databases/:databaseId')
      .body<UpdateLinkedDatabaseRequest>()
      .returns<LinkedDatabase>(),
    deleteLinkedDatabase: endpoint.delete('/v1/databases/:databaseId').returns<null>(),
    linkDatabaseToProject: endpoint.put('/v1/databases/:databaseId/projects/:projectId').returns<LinkedDatabase>(),
    unlinkDatabaseFromProject: endpoint
      .delete('/v1/databases/:databaseId/projects/:projectId')
      .returns<LinkedDatabase>(),
    listDatabaseTables: endpoint.get('/v1/databases/:databaseId/tables').returns<DatabaseTableList>(),
    listDatabaseRows: endpoint.get('/v1/databases/:databaseId/rows').query<DatabaseRowsQuery>().returns<DatabaseRows>(),
    runDatabaseQuery: endpoint
      .post('/v1/databases/:databaseId/query')
      .body<RunDatabaseQueryRequest>()
      .returns<DatabaseRows>(),
    proposeDatabaseChange: endpoint
      .post('/v1/databases/:databaseId/changes')
      .body<ProposeDatabaseChangeRequest>()
      .returns<DatabaseChangeProposal>(),
    listLinkedDeployments: endpoint.get('/v1/deployments').returns<LinkedDeploymentList>(),
    createLinkedDeployment: endpoint
      .post('/v1/deployments')
      .body<CreateLinkedDeploymentRequest>()
      .returns<LinkedDeployment>(),
    updateLinkedDeployment: endpoint
      .patch('/v1/deployments/:deploymentId')
      .body<UpdateLinkedDeploymentRequest>()
      .returns<LinkedDeployment>(),
    deleteLinkedDeployment: endpoint.delete('/v1/deployments/:deploymentId').returns<null>(),
    linkDeploymentToProject: endpoint
      .put('/v1/deployments/:deploymentId/projects/:projectId')
      .returns<LinkedDeployment>(),
    unlinkDeploymentFromProject: endpoint
      .delete('/v1/deployments/:deploymentId/projects/:projectId')
      .returns<LinkedDeployment>(),
    controlDeployment: endpoint
      .post('/v1/deployments/:deploymentId/control')
      .body<ControlDeploymentRequest>()
      .returns<DeploymentControlProposal>(),
    listProjectResources: endpoint.get('/v1/code/projects/:projectId/resources').returns<ProjectResources>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listLinkedDatabases: (options?: RequestOptions) => request('listLinkedDatabases', {}, options),
    createLinkedDatabase: (body: CreateLinkedDatabaseRequest, options?: RequestOptions) =>
      request('createLinkedDatabase', { body }, options),
    updateLinkedDatabase: (databaseId: Id, body: UpdateLinkedDatabaseRequest, options?: RequestOptions) =>
      request('updateLinkedDatabase', { path: { databaseId }, body }, options),
    deleteLinkedDatabase: (databaseId: Id, options?: RequestOptions) =>
      request('deleteLinkedDatabase', { path: { databaseId } }, options),
    linkDatabaseToProject: (databaseId: Id, projectId: Id, options?: RequestOptions) =>
      request('linkDatabaseToProject', { path: { databaseId, projectId } }, options),
    unlinkDatabaseFromProject: (databaseId: Id, projectId: Id, options?: RequestOptions) =>
      request('unlinkDatabaseFromProject', { path: { databaseId, projectId } }, options),
    listDatabaseTables: (databaseId: Id, options?: RequestOptions) =>
      request('listDatabaseTables', { path: { databaseId } }, options),
    listDatabaseRows: (databaseId: Id, query: DatabaseRowsQuery, options?: RequestOptions) =>
      request('listDatabaseRows', { path: { databaseId }, query }, options),
    runDatabaseQuery: (databaseId: Id, body: RunDatabaseQueryRequest, options?: RequestOptions) =>
      request('runDatabaseQuery', { path: { databaseId }, body }, options),
    proposeDatabaseChange: (databaseId: Id, body: ProposeDatabaseChangeRequest, options?: RequestOptions) =>
      request('proposeDatabaseChange', { path: { databaseId }, body }, options),
    listLinkedDeployments: (options?: RequestOptions) => request('listLinkedDeployments', {}, options),
    createLinkedDeployment: (body: CreateLinkedDeploymentRequest, options?: RequestOptions) =>
      request('createLinkedDeployment', { body }, options),
    updateLinkedDeployment: (deploymentId: Id, body: UpdateLinkedDeploymentRequest, options?: RequestOptions) =>
      request('updateLinkedDeployment', { path: { deploymentId }, body }, options),
    deleteLinkedDeployment: (deploymentId: Id, options?: RequestOptions) =>
      request('deleteLinkedDeployment', { path: { deploymentId } }, options),
    linkDeploymentToProject: (deploymentId: Id, projectId: Id, options?: RequestOptions) =>
      request('linkDeploymentToProject', { path: { deploymentId, projectId } }, options),
    unlinkDeploymentFromProject: (deploymentId: Id, projectId: Id, options?: RequestOptions) =>
      request('unlinkDeploymentFromProject', { path: { deploymentId, projectId } }, options),
    controlDeployment: (deploymentId: Id, body: ControlDeploymentRequest, options?: RequestOptions) =>
      request('controlDeployment', { path: { deploymentId }, body }, options),
    listProjectResources: (projectId: Id, options?: RequestOptions) =>
      request('listProjectResources', { path: { projectId } }, options),
    // @gen:client
  }),
});
