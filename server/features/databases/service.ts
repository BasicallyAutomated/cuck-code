/**
 * THE store of an organisation's databases and deployments and their links to projects (./repo.ts; the rules in
 * ./access.ts). Every read is of the organisation the request acts in; another organisation's row answers not found.
 *
 *  - A SQLite database is a file on this machine that exists and is SQLite, never this app's own database file, and
 *    only this app's admins name one (./access.ts › mayAddFile).
 *  - A PostgreSQL database names a paired machine and a credential of the person setting it (a `secret` holding the
 *    connection URI, or an `env_set` of PG* variables): by name only, checked to exist in their own store.
 *  - A deployment names one of the deploy desk's targets by id (../deploys/local.ts); its name comes from the desk.
 *  - A link joins a resource and a project of the SAME organisation that the person may open.
 */
import { randomUUID } from 'node:crypto';
import { openSync, readSync, closeSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, normalize } from 'node:path';
import type { Kysely } from 'kysely';
import type { Principal } from '../../core/auth/principal.ts';
import { databaseTarget } from '../../core/config.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { conflict, forbidden, notFound, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { mayOpenProject } from '../code/projects-service.ts';
import { currentOrg, mayAddFile, mayManage, maySee } from './access.ts';
import {
  databaseRecord,
  databasesDb,
  deploymentRecord,
  type DatabaseEngine,
  type DatabaseRecord,
  type DatabasesDb,
  type DeploymentRecord,
} from './repo.ts';

export interface StoreEnv {
  readonly db: Kysely<CoreTables>;
  readonly services: Pick<AppServices, 'config' | 'now'>;
}

export interface DatabaseInput {
  readonly name: string;
  readonly engine: DatabaseEngine;
  readonly filePath?: string | null;
  readonly machineId?: string | null;
  readonly machineFolder?: string | null;
  readonly credentialName?: string | null;
  readonly notes?: string;
}
export type DatabasePatch = Partial<Omit<DatabaseInput, 'engine'>>;

export interface DeploymentInput {
  readonly targetId: string;
  readonly url?: string | null;
  readonly notes?: string;
}
export type DeploymentPatch = Partial<Omit<DeploymentInput, 'targetId'>>;

export type Need = 'see' | 'manage';

const TARGET_ID = /^[a-z][a-z0-9-]{1,39}$/;
const NOTES_MAX = 8000;
const SQLITE_HEADER = 'SQLite format 3\0';
/** The credential types a PostgreSQL connection is read from (./postgres.ts). */
export const POSTGRES_CREDENTIAL_TYPES: readonly string[] = ['secret', 'env_set'];

const noDatabase = () => notFound('The database');
const noDeployment = () => notFound('The deployment');

function checkNotes(notes: string | undefined): void {
  if (notes !== undefined && notes.length > NOTES_MAX)
    throw validation(`Notes hold at most ${String(NOTES_MAX)} characters.`);
}

function orgOf(principal: Principal): string {
  const org = currentOrg(principal);
  if (org === null) throw forbidden('Choose an organisation first.');
  return org;
}

async function linksOf(
  db: DatabasesDb,
  table: 'project_databases' | 'project_deployments',
  ids: readonly string[],
): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>(ids.map((id) => [id, []]));
  if (ids.length === 0) return found;
  const rows =
    table === 'project_databases'
      ? await db
          .selectFrom('project_databases')
          .select(['database_id as id', 'project_id'])
          .where('database_id', 'in', ids)
          .orderBy('linked_at')
          .execute()
      : await db
          .selectFrom('project_deployments')
          .select(['deployment_id as id', 'project_id'])
          .where('deployment_id', 'in', ids)
          .orderBy('linked_at')
          .execute();
  for (const row of rows) found.get(row.id)?.push(row.project_id);
  return found;
}

/** A SQLite file this machine may open: absolute, a SQLite file, never this app's own database. */
export function checkSqliteFile(services: Pick<AppServices, 'config'>, given: string): string {
  if (!isAbsolute(given) || given.includes('\0'))
    throw validation('A SQLite database is an absolute path to its file.');
  let real: string;
  try {
    real = realpathSync(normalize(given));
    if (!statSync(real).isFile()) throw new Error('not a file');
  } catch {
    throw validation('No SQLite file is at that path on this machine.');
  }
  const own = databaseTarget(services.config).url;
  const ownReal = (() => {
    try {
      return realpathSync(own);
    } catch {
      return own;
    }
  })();
  if (real === ownReal || real.startsWith(`${ownReal}-`)) throw forbidden('This app’s own database is not linkable.');
  const fd = openSync(real, 'r');
  try {
    const head = Buffer.alloc(SQLITE_HEADER.length);
    readSync(fd, head, 0, head.length, 0);
    if (head.toString('latin1') !== SQLITE_HEADER) throw validation('That file is not a SQLite database.');
  } finally {
    closeSync(fd);
  }
  return real;
}

function checkFolder(folder: string): void {
  if (!folder.startsWith('/') || folder.length > 1024 || /[\r\n\0]/.test(folder))
    throw validation('The machine’s folder is an absolute path (one of its worker’s folders).');
}

async function checkPostgres(
  db: DatabasesDb,
  principal: Principal,
  machineId: string,
  credential: string,
): Promise<void> {
  const machine = await db.selectFrom('machines').select('id').where('id', '=', machineId).executeTakeFirst();
  if (machine === undefined) throw validation('That machine is not paired with this app.');
  const row = await db
    .selectFrom('credentials')
    .select('type')
    .where('user_id', '=', principal.userId)
    .where('name', '=', credential)
    .executeTakeFirst();
  if (row === undefined) throw validation(`You have no credential named ${credential}.`);
  if (!POSTGRES_CREDENTIAL_TYPES.includes(row.type))
    throw validation('A PostgreSQL connection is a secret (its URI) or an environment set (PGHOST, PGPASSWORD…).');
}

// ── Databases ──────────────────────────────────────────────────────────────────────────────────────────────────

export async function listDatabases(env: StoreEnv, principal: Principal): Promise<readonly DatabaseRecord[]> {
  const org = currentOrg(principal);
  if (org === null || !maySee(principal, org)) return [];
  const db = databasesDb(env.db);
  const rows = await db.selectFrom('linked_databases').selectAll().where('org_id', '=', org).orderBy('name').execute();
  const links = await linksOf(
    db,
    'project_databases',
    rows.map((row) => row.id),
  );
  return rows.map((row) => databaseRecord(row, links.get(row.id) ?? []));
}

/** One database `principal` may `need` (not found otherwise, whatever the reason). */
export async function getDatabase(
  env: StoreEnv,
  principal: Principal,
  id: string,
  need: Need = 'see',
): Promise<DatabaseRecord> {
  if (!isUuid(id)) throw noDatabase();
  const db = databasesDb(env.db);
  const row = await db.selectFrom('linked_databases').selectAll().where('id', '=', id).executeTakeFirst();
  if (row === undefined || !maySee(principal, row.org_id)) throw noDatabase();
  if (need === 'manage' && !mayManage(principal, row.org_id))
    throw forbidden('Only the organisation’s managers change its databases.');
  return databaseRecord(row, (await linksOf(db, 'project_databases', [id])).get(id) ?? []);
}

async function nameFree(db: DatabasesDb, org: string, name: string, except: string | null): Promise<void> {
  const taken = await db
    .selectFrom('linked_databases')
    .select('id')
    .where('org_id', '=', org)
    .where('name', '=', name)
    .executeTakeFirst();
  if (taken !== undefined && taken.id !== except) throw conflict('A database of that name is already linked.');
}

/** A PostgreSQL connection's check before it is saved (../reads.ts › checkLink: its password and role). */
export type LinkCheck = (draft: DatabaseRecord) => Promise<void>;

/** The record a PostgreSQL connection would have, for its check before it is saved. */
const draftOf = (
  base: Pick<DatabaseRecord, 'id' | 'orgId' | 'name' | 'notes' | 'projectIds'>,
  connection: { machineId: string; machineFolder: string; credentialName: string },
  principal: Principal,
  now: Date,
): DatabaseRecord => ({
  ...base,
  engine: 'postgres',
  filePath: null,
  ...connection,
  credentialOwnerId: principal.userId,
  createdAt: now,
  updatedAt: now,
});

export async function createDatabase(
  env: StoreEnv,
  principal: Principal,
  input: DatabaseInput,
  check: LinkCheck | null = null,
): Promise<DatabaseRecord> {
  const org = orgOf(principal);
  if (!mayManage(principal, org)) throw forbidden('Only the organisation’s managers add databases.');
  const db = databasesDb(env.db);
  const name = input.name.trim();
  if (name === '' || name.length > 80) throw validation('A database needs a name of 1 to 80 characters.');
  checkNotes(input.notes);
  await nameFree(db, org, name, null);
  let filePath: string | null = null;
  let machineId: string | null = null;
  let machineFolder: string | null = null;
  let credential: string | null = null;
  if (input.engine === 'sqlite') {
    if (!mayAddFile(principal)) throw forbidden('Only this app’s admins link a SQLite file on this machine.');
    filePath = checkSqliteFile(env.services, input.filePath ?? '');
  } else {
    machineId = input.machineId ?? null;
    machineFolder = input.machineFolder ?? null;
    credential = input.credentialName ?? null;
    if (machineId === null || credential === null || machineFolder === null)
      throw validation('A PostgreSQL database needs a machine, a folder on it and a credential.');
    checkFolder(machineFolder);
    await checkPostgres(db, principal, machineId, credential);
  }
  const now = env.services.now();
  const id = randomUUID();
  if (check !== null && machineId !== null && machineFolder !== null && credential !== null) {
    const base = { id, orgId: org, name, notes: input.notes ?? '', projectIds: [] };
    await check(draftOf(base, { machineId, machineFolder, credentialName: credential }, principal, now));
  }
  await db
    .insertInto('linked_databases')
    .values({
      id,
      org_id: org,
      name,
      engine: input.engine,
      file_path: filePath,
      machine_id: machineId,
      machine_folder: machineFolder,
      credential_name: credential,
      credential_owner: credential === null ? null : principal.userId,
      notes: input.notes ?? '',
      created_by: principal.userId,
      created_at: now,
      updated_at: now,
    })
    .execute();
  return getDatabase(env, principal, id);
}

export async function updateDatabase(
  env: StoreEnv,
  principal: Principal,
  id: string,
  patch: DatabasePatch,
  check: LinkCheck | null = null,
): Promise<DatabaseRecord> {
  const current = await getDatabase(env, principal, id, 'manage');
  const db = databasesDb(env.db);
  const name = patch.name?.trim();
  if (name !== undefined) {
    if (name === '' || name.length > 80) throw validation('A database needs a name of 1 to 80 characters.');
    await nameFree(db, current.orgId, name, id);
  }
  checkNotes(patch.notes);
  const set: Record<string, unknown> = { updated_at: env.services.now() };
  if (name !== undefined) set['name'] = name;
  if (patch.notes !== undefined) set['notes'] = patch.notes;
  if (current.engine === 'sqlite' && patch.filePath != null && patch.filePath !== current.filePath) {
    if (!mayAddFile(principal)) throw forbidden('Only this app’s admins link a SQLite file on this machine.');
    set['file_path'] = checkSqliteFile(env.services, patch.filePath);
  }
  if (current.engine === 'postgres' && patch.machineFolder != null) {
    checkFolder(patch.machineFolder);
    set['machine_folder'] = patch.machineFolder;
  }
  if (current.engine === 'postgres' && (patch.machineId != null || patch.credentialName != null)) {
    const machineId = patch.machineId ?? current.machineId ?? '';
    const credential = patch.credentialName ?? current.credentialName ?? '';
    await checkPostgres(db, principal, machineId, credential);
    set['machine_id'] = machineId;
    // The credential is read from the store of whoever set it last: a change of it is theirs.
    set['credential_name'] = credential;
    set['credential_owner'] = principal.userId;
  }
  const connection = {
    machineId: (set['machine_id'] as string | undefined) ?? current.machineId ?? '',
    machineFolder: (set['machine_folder'] as string | undefined) ?? current.machineFolder ?? '',
    credentialName: (set['credential_name'] as string | undefined) ?? current.credentialName ?? '',
  };
  if (check !== null && current.engine === 'postgres' && ('machine_id' in set || 'machine_folder' in set))
    await check(draftOf(current, connection, principal, env.services.now()));
  await db.updateTable('linked_databases').set(set).where('id', '=', id).execute();
  return getDatabase(env, principal, id);
}

export async function deleteDatabase(env: StoreEnv, principal: Principal, id: string): Promise<void> {
  await getDatabase(env, principal, id, 'manage');
  await databasesDb(env.db).deleteFrom('linked_databases').where('id', '=', id).execute();
}

// ── Deployments ────────────────────────────────────────────────────────────────────────────────────────────────

export async function listDeployments(env: StoreEnv, principal: Principal): Promise<readonly DeploymentRecord[]> {
  const org = currentOrg(principal);
  if (org === null || !maySee(principal, org)) return [];
  const db = databasesDb(env.db);
  const rows = await db
    .selectFrom('linked_deployments')
    .selectAll()
    .where('org_id', '=', org)
    .orderBy('target_id')
    .execute();
  const links = await linksOf(
    db,
    'project_deployments',
    rows.map((row) => row.id),
  );
  return rows.map((row) => deploymentRecord(row, links.get(row.id) ?? []));
}

export async function getDeployment(
  env: StoreEnv,
  principal: Principal,
  id: string,
  need: Need = 'see',
): Promise<DeploymentRecord> {
  if (!isUuid(id)) throw noDeployment();
  const db = databasesDb(env.db);
  const row = await db.selectFrom('linked_deployments').selectAll().where('id', '=', id).executeTakeFirst();
  if (row === undefined || !maySee(principal, row.org_id)) throw noDeployment();
  if (need === 'manage' && !mayManage(principal, row.org_id))
    throw forbidden('Only the organisation’s managers change its deployments.');
  return deploymentRecord(row, (await linksOf(db, 'project_deployments', [id])).get(id) ?? []);
}

function checkUrl(url: string | null | undefined): void {
  if (url == null) return;
  if (!/^https?:\/\/\S+$/.test(url) || url.length > 1024) throw validation('A deployment’s address is an http(s) URL.');
}

export async function createDeployment(
  env: StoreEnv,
  principal: Principal,
  input: DeploymentInput,
): Promise<DeploymentRecord> {
  const org = orgOf(principal);
  if (!mayManage(principal, org)) throw forbidden('Only the organisation’s managers add deployments.');
  if (!TARGET_ID.test(input.targetId)) throw validation('A deployment is a deploy target’s id (a-z, 0-9 and -).');
  checkUrl(input.url);
  checkNotes(input.notes);
  const db = databasesDb(env.db);
  const taken = await db
    .selectFrom('linked_deployments')
    .select('id')
    .where('org_id', '=', org)
    .where('target_id', '=', input.targetId)
    .executeTakeFirst();
  if (taken !== undefined) throw conflict('That deployment is already listed.');
  const now = env.services.now();
  const id = randomUUID();
  await db
    .insertInto('linked_deployments')
    .values({
      id,
      org_id: org,
      target_id: input.targetId,
      url: input.url ?? null,
      notes: input.notes ?? '',
      created_by: principal.userId,
      created_at: now,
      updated_at: now,
    })
    .execute();
  return getDeployment(env, principal, id);
}

export async function updateDeployment(
  env: StoreEnv,
  principal: Principal,
  id: string,
  patch: DeploymentPatch,
): Promise<DeploymentRecord> {
  await getDeployment(env, principal, id, 'manage');
  checkUrl(patch.url);
  checkNotes(patch.notes);
  const set: Record<string, unknown> = { updated_at: env.services.now() };
  if (patch.url !== undefined) set['url'] = patch.url;
  if (patch.notes !== undefined) set['notes'] = patch.notes;
  await databasesDb(env.db).updateTable('linked_deployments').set(set).where('id', '=', id).execute();
  return getDeployment(env, principal, id);
}

export async function deleteDeployment(env: StoreEnv, principal: Principal, id: string): Promise<void> {
  await getDeployment(env, principal, id, 'manage');
  await databasesDb(env.db).deleteFrom('linked_deployments').where('id', '=', id).execute();
}

// ── Links ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** The project, when `principal` may open it and it is of `orgId` (not found otherwise). */
async function projectIn(env: StoreEnv, principal: Principal, projectId: string, orgId: string): Promise<void> {
  if (!(await mayOpenProject(env.db, principal, projectId))) throw notFound('The project');
  const row = await databasesDb(env.db)
    .selectFrom('code_projects')
    .select('org_id')
    .where('id', '=', projectId)
    .executeTakeFirst();
  if (row?.org_id !== orgId)
    throw validation('A database or deployment links only to projects of its own organisation.');
}

export async function linkDatabase(
  env: StoreEnv,
  principal: Principal,
  id: string,
  projectId: string,
  linked: boolean,
): Promise<DatabaseRecord> {
  const current = await getDatabase(env, principal, id, 'manage');
  const db = databasesDb(env.db);
  if (linked) {
    await projectIn(env, principal, projectId, current.orgId);
    if (!current.projectIds.includes(projectId))
      await db
        .insertInto('project_databases')
        .values({ project_id: projectId, database_id: id, linked_by: principal.userId, linked_at: env.services.now() })
        .execute();
  } else {
    await db
      .deleteFrom('project_databases')
      .where('project_id', '=', projectId)
      .where('database_id', '=', id)
      .execute();
  }
  return getDatabase(env, principal, id);
}

export async function linkDeployment(
  env: StoreEnv,
  principal: Principal,
  id: string,
  projectId: string,
  linked: boolean,
): Promise<DeploymentRecord> {
  const current = await getDeployment(env, principal, id, 'manage');
  const db = databasesDb(env.db);
  if (linked) {
    await projectIn(env, principal, projectId, current.orgId);
    if (!current.projectIds.includes(projectId))
      await db
        .insertInto('project_deployments')
        .values({
          project_id: projectId,
          deployment_id: id,
          linked_by: principal.userId,
          linked_at: env.services.now(),
        })
        .execute();
  } else {
    await db
      .deleteFrom('project_deployments')
      .where('project_id', '=', projectId)
      .where('deployment_id', '=', id)
      .execute();
  }
  return getDeployment(env, principal, id);
}

/**
 * A project's linked databases and deployments, for anyone who may open the project (its chats are told them):
 * names, engines and notes, never a secret.
 */
export async function projectResources(
  env: StoreEnv,
  principal: Principal,
  projectId: string,
): Promise<{ readonly databases: readonly DatabaseRecord[]; readonly deployments: readonly DeploymentRecord[] }> {
  if (!(await mayOpenProject(env.db, principal, projectId))) throw notFound('The project');
  const db = databasesDb(env.db);
  const dbRows = await db
    .selectFrom('linked_databases as d')
    .innerJoin('project_databases as l', 'l.database_id', 'd.id')
    .selectAll('d')
    .where('l.project_id', '=', projectId)
    .orderBy('d.name')
    .execute();
  const depRows = await db
    .selectFrom('linked_deployments as d')
    .innerJoin('project_deployments as l', 'l.deployment_id', 'd.id')
    .selectAll('d')
    .where('l.project_id', '=', projectId)
    .orderBy('d.target_id')
    .execute();
  const dbLinks = await linksOf(
    db,
    'project_databases',
    dbRows.map((row) => row.id),
  );
  const depLinks = await linksOf(
    db,
    'project_deployments',
    depRows.map((row) => row.id),
  );
  return {
    databases: dbRows.map((row) => databaseRecord(row, dbLinks.get(row.id) ?? [])),
    deployments: depRows.map((row) => deploymentRecord(row, depLinks.get(row.id) ?? [])),
  };
}
