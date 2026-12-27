/**
 * THE secret store (A3.14): the only reader and writer of `project_secrets`. A value comes in once (put, or an
 * import's move), is sealed under the store's own key (./key.ts) and comes out again in exactly one place:
 * `deliver`, which the resolver (./resolver.ts) calls at the runner's exec boundary. Every other answer is a name and
 * its metadata.
 *
 *   listForProject / putForProject / deleteForProject   a project's own, plus its organisation's (marked overridden
 *                                                      where a project secret replaces one)
 *   listForOrg / putForOrg / deleteForOrg               the current organisation's
 *   importFound                                         A2d.4's sink: the legacy import's secret scan moves what it
 *                                                      found in a project's files here (source `import`)
 *   namesFor / deliver                                  the resolver's two calls
 *
 * Every value registered with `HELD_SECRETS` when it passes through this process (a write or a delivery), so the
 * server's log censoring replaces it wherever it appears.
 */
import { randomUUID } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import type { ProjectSecret, ProjectSecretList, PutProjectSecretRequest } from '../../../src/api/contract/index.ts';
import {
  MAX_SECRET_VALUE_LENGTH,
  MIN_SECRET_VALUE_LENGTH,
  SECRET_NAME_PATTERN,
} from '../../../src/api/worker/http/code.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { notFound, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { HELD_SECRETS, open, seal, Secret, secretMarker } from '../../core/secrets/index.ts';
import { aadOf, secretsKey } from './key.ts';
import { secretsDb, type SecretScope, type SecretSource, type SecretsDb } from './repo.ts';
import { DEFAULT_RIGHTS, requireManage, type SecretRights } from './rights.ts';

/** What every call works with: the request's (tenant) handle, the services, and the rights decisions. */
export interface SecretsEnv {
  readonly db: Kysely<CoreTables>;
  readonly services: AppServices;
  readonly rights?: SecretRights;
}

const rightsOf = (env: SecretsEnv): SecretRights => env.rights ?? DEFAULT_RIGHTS;

export function checkName(name: string): string {
  if (!SECRET_NAME_PATTERN.test(name)) {
    throw validation(
      'A secret name is an environment variable name: letters, digits and _, not starting with a digit or CC_.',
    );
  }
  return name;
}

export function checkValue(value: string): Secret {
  if (value.length < MIN_SECRET_VALUE_LENGTH) {
    // A shorter value could not be told apart from ordinary text, so it could not be kept out of output.
    throw validation(`A secret is at least ${String(MIN_SECRET_VALUE_LENGTH)} characters.`);
  }
  if (value.length > MAX_SECRET_VALUE_LENGTH || value.includes('\0')) throw validation('That value cannot be stored.');
  return new Secret(value);
}

interface Row {
  readonly id: string;
  readonly scope: SecretScope;
  readonly name: string;
  readonly description: string;
  readonly source: SecretSource;
  readonly updated_at: Date;
  readonly last_used_at: Date | null;
  readonly updated_by_name: string | null;
}

function metadata(db: SecretsDb) {
  return db
    .selectFrom('project_secrets as s')
    .leftJoin('users as u', 'u.id', 's.updated_by')
    .select([
      's.id',
      's.scope',
      's.name',
      's.description',
      's.source',
      's.updated_at',
      's.last_used_at',
      'u.display_name as updated_by_name',
    ]);
}

function view(row: Row, overridden = false): ProjectSecret {
  return {
    name: row.name,
    scope: row.scope,
    description: row.description,
    source: row.source,
    overridden,
    updatedAt: row.updated_at.toISOString(),
    updatedBy: row.updated_by_name,
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
  };
}

const byName = (a: ProjectSecret, b: ProjectSecret): number =>
  a.name === b.name ? (a.scope === 'project' ? -1 : 1) : a.name < b.name ? -1 : 1;

// ── a project's ──

export async function listForProject(
  env: SecretsEnv,
  principal: Principal,
  projectId: string,
): Promise<ProjectSecretList> {
  const rights = await rightsOf(env).project(env.db, env.services, principal, projectId);
  const db = secretsDb(env.db);
  const own = (await metadata(db)
    .where('s.scope', '=', 'project')
    .where('s.project_id', '=', projectId)
    .execute()) as Row[];
  const inherited =
    rights.place.scope === 'org' && rights.place.orgId !== null
      ? ((await metadata(db)
          .where('s.scope', '=', 'org')
          .where('s.org_id', '=', rights.place.orgId)
          .execute()) as Row[])
      : [];
  const names = new Set(own.map((row) => row.name));
  return {
    items: [...own.map((row) => view(row)), ...inherited.map((row) => view(row, names.has(row.name)))].sort(byName),
    canManage: rights.manage,
  };
}

async function upsert(
  env: SecretsEnv,
  principal: Principal,
  where: { readonly scope: SecretScope; readonly projectId: string | null; readonly orgId: string | null },
  name: string,
  secret: Secret,
  description: string | undefined,
  source: SecretSource,
): Promise<Row> {
  const db = secretsDb(env.db);
  const now = env.services.now();
  const owner = where.scope === 'project' ? where.projectId : where.orgId;
  if (owner === null) throw validation('A secret needs its project or organisation.');
  const sealed = seal(secretsKey(env.services), aadOf(where.scope, owner, name), secret.reveal());
  HELD_SECRETS.add(secret.reveal(), secretMarker(name));
  // One statement: two people setting the same name at once both succeed, the later write wins (no 500 on the
  // unique index). The partial indexes are named by their columns and predicate.
  const row = await db
    .insertInto('project_secrets')
    .values({
      id: randomUUID(),
      scope: where.scope,
      project_id: where.projectId,
      org_id: where.orgId,
      name,
      description: description ?? '',
      sealed,
      source,
      created_by: principal.userId,
      updated_by: principal.userId,
      created_at: now,
      updated_at: now,
    })
    .onConflict((oc) =>
      // The predicates are literals, not parameters: SQLite matches a partial index only by a WHERE it can prove.
      (where.scope === 'project'
        ? oc.columns(['project_id', 'name']).where(sql<boolean>`scope = 'project'`)
        : oc.columns(['org_id', 'name']).where(sql<boolean>`scope = 'org'`)
      ).doUpdateSet({
        sealed,
        source,
        updated_by: principal.userId,
        updated_at: now,
        ...(description === undefined ? {} : { description }),
      }),
    )
    .returning('id')
    .executeTakeFirstOrThrow();
  return metadata(db).where('s.id', '=', row.id).executeTakeFirstOrThrow();
}

export async function putForProject(
  env: SecretsEnv,
  principal: Principal,
  projectId: string,
  name: string,
  body: PutProjectSecretRequest,
): Promise<ProjectSecret> {
  checkName(name);
  const secret = checkValue(body.value);
  const rights = await rightsOf(env).project(env.db, env.services, principal, projectId);
  requireManage(rights.manage, 'this project');
  const row = await upsert(
    env,
    principal,
    { scope: 'project', projectId, orgId: rights.place.orgId },
    name,
    secret,
    body.description,
    'manual',
  );
  return view(row);
}

export async function deleteForProject(
  env: SecretsEnv,
  principal: Principal,
  projectId: string,
  name: string,
): Promise<null> {
  checkName(name);
  const rights = await rightsOf(env).project(env.db, env.services, principal, projectId);
  requireManage(rights.manage, 'this project');
  const gone = await secretsDb(env.db)
    .deleteFrom('project_secrets')
    .where('scope', '=', 'project')
    .where('project_id', '=', projectId)
    .where('name', '=', name)
    .executeTakeFirst();
  if (gone.numDeletedRows === 0n) throw notFound('The secret');
  return null;
}

// ── an organisation's ──

export async function listForOrg(env: SecretsEnv, principal: Principal): Promise<ProjectSecretList> {
  const rights = rightsOf(env).org(principal);
  requireList(rights.list);
  const rows = (await metadata(secretsDb(env.db))
    .where('s.scope', '=', 'org')
    .where('s.org_id', '=', rights.orgId)
    .execute()) as Row[];
  return { items: rows.map((row) => view(row)).sort(byName), canManage: rights.manage };
}

function requireList(list: boolean): void {
  if (!list) throw notFound('The organisation secrets');
}

export async function putForOrg(
  env: SecretsEnv,
  principal: Principal,
  name: string,
  body: PutProjectSecretRequest,
): Promise<ProjectSecret> {
  checkName(name);
  const secret = checkValue(body.value);
  const rights = rightsOf(env).org(principal);
  requireManage(rights.manage, 'the organisation');
  const where = { scope: 'org' as const, projectId: null, orgId: rights.orgId };
  return view(await upsert(env, principal, where, name, secret, body.description, 'manual'));
}

export async function deleteForOrg(env: SecretsEnv, principal: Principal, name: string): Promise<null> {
  checkName(name);
  const rights = rightsOf(env).org(principal);
  requireManage(rights.manage, 'the organisation');
  const gone = await secretsDb(env.db)
    .deleteFrom('project_secrets')
    .where('scope', '=', 'org')
    .where('org_id', '=', rights.orgId)
    .where('name', '=', name)
    .executeTakeFirst();
  if (gone.numDeletedRows === 0n) throw notFound('The secret');
  return null;
}

// ── A2d.4's sink: a legacy import's found secrets ──

/** One secret the import's scan found (the value held as a `Secret`, never a string, until it is sealed here). */
export interface FoundSecret {
  /** The name to keep it under (the variable it was assigned to, or one the person chose). */
  readonly name: string;
  readonly value: Secret;
  /** Where it was found (`config/.env:3`), kept as the description. */
  readonly foundAt?: string;
}

export interface ImportOutcome {
  readonly imported: readonly string[];
  readonly skipped: readonly { readonly name: string; readonly reason: 'exists' | 'invalid' }[];
}

/**
 * Moves secrets a project's import found into its store (source `import`). An existing secret of the same name is
 * kept unless `replace`; an unusable name or value is skipped with its reason, never half-stored. The caller (the
 * import job) then redacts the files it found them in: this sink only stores.
 */
export async function importFound(
  env: SecretsEnv,
  principal: Principal,
  projectId: string,
  found: readonly FoundSecret[],
  options: { readonly replace?: boolean } = {},
): Promise<ImportOutcome> {
  const rights = await rightsOf(env).project(env.db, env.services, principal, projectId);
  requireManage(rights.manage, 'this project');
  const db = secretsDb(env.db);
  const existing = new Set(
    (
      await db
        .selectFrom('project_secrets')
        .select('name')
        .where('scope', '=', 'project')
        .where('project_id', '=', projectId)
        .execute()
    ).map((row) => row.name),
  );
  const imported: string[] = [];
  const skipped: { name: string; reason: 'exists' | 'invalid' }[] = [];
  for (const item of found) {
    const valid = SECRET_NAME_PATTERN.test(item.name) && item.value.reveal().length >= MIN_SECRET_VALUE_LENGTH;
    if (!valid) {
      skipped.push({ name: item.name, reason: 'invalid' });
      continue;
    }
    if (existing.has(item.name) && options.replace !== true) {
      skipped.push({ name: item.name, reason: 'exists' });
      continue;
    }
    const description = item.foundAt === undefined ? undefined : `Imported from ${item.foundAt}`.slice(0, 200);
    await upsert(
      env,
      principal,
      { scope: 'project', projectId, orgId: rights.place.orgId },
      item.name,
      item.value,
      description,
      'import',
    );
    existing.add(item.name);
    imported.push(item.name);
  }
  return { imported, skipped };
}

// ── the resolver's two calls ──

interface Scoped {
  readonly projectId: string;
  readonly orgId: string | null;
}

/** The rows a project's commands receive: its own, then its organisation's that no own row replaces. */
async function inScope(db: SecretsDb, scoped: Scoped) {
  const own = await db
    .selectFrom('project_secrets')
    .select(['id', 'scope', 'name', 'sealed'])
    .where('scope', '=', 'project')
    .where('project_id', '=', scoped.projectId)
    .execute();
  const org =
    scoped.orgId === null
      ? []
      : await db
          .selectFrom('project_secrets')
          .select(['id', 'scope', 'name', 'sealed'])
          .where('scope', '=', 'org')
          .where('org_id', '=', scoped.orgId)
          .execute();
  const names = new Set(own.map((row) => row.name));
  return [...own, ...org.filter((row) => !names.has(row.name))];
}

/** The names a project's commands receive (no value is opened). */
export async function namesFor(env: SecretsEnv, principal: Principal, projectId: string): Promise<readonly string[]> {
  const rights = await rightsOf(env).project(env.db, env.services, principal, projectId);
  const orgId = rights.place.scope === 'org' ? rights.place.orgId : null;
  return (await inScope(secretsDb(env.db), { projectId, orgId })).map((row) => row.name).sort();
}

/**
 * The values, for the runner's exec boundary only (./resolver.ts). Re-checks the caller's right to use them, opens
 * each sealed row, stamps `last_used_at` and registers each value for redaction. `stamp: false` opens them for
 * redaction alone (a terminal's stream): nothing is stamped as used.
 */
export async function deliver(
  env: SecretsEnv,
  principal: Principal,
  projectId: string,
  options: { readonly stamp?: boolean } = {},
): Promise<ReadonlyMap<string, Secret>> {
  const rights = await rightsOf(env).project(env.db, env.services, principal, projectId);
  const orgId = rights.place.scope === 'org' ? rights.place.orgId : null;
  const db = secretsDb(env.db);
  const rows = await inScope(db, { projectId, orgId });
  const key = secretsKey(env.services);
  const values = new Map<string, Secret>();
  for (const row of rows) {
    const owner = row.scope === 'project' ? projectId : (orgId ?? '');
    const value = open(key, aadOf(row.scope, owner, row.name), row.sealed);
    HELD_SECRETS.add(value, secretMarker(row.name));
    values.set(row.name, new Secret(value));
  }
  if (options.stamp !== false && rows.length > 0) {
    await db
      .updateTable('project_secrets')
      .set({ last_used_at: env.services.now() })
      .where(
        'id',
        'in',
        rows.map((row) => row.id),
      )
      .execute();
  }
  return values;
}
