/**
 * The storage limits' endpoints (A1.5; src/api/contract/storage-limits.ts): each organisation's and person's use,
 * MEASURED from their project folders, beside its limit; setting one or clearing it back to the server default. All
 * need the server's `server.limits.manage` (a server admin's right), checked before anything is read. The rules
 * (positive whole bytes or none, nothing deleted when lowered) are ./limits.ts's. System scope: the rows have no
 * organisation, and the subjects are every organisation and person on the server.
 */
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { sql, type Kysely } from 'kysely';
import type { StorageLimitList, StorageSubjectKind, StorageSubjectUsage } from '../../../src/api/contract/index.ts';
import {
  setStorageLimitRequestSchema,
  storageLimitListSchema,
  storageLimitsQuerySchema,
  storageSubjectUsageSchema,
} from '../../../src/api/worker/http/storage-limits.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { notFound } from '../../core/errors.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { bytesUnder, setLimit, type StorageTables } from './limits.ts';
import { resolveRoot, subjectDir } from './root.ts';

const LIST_LIMIT = 50;

type SubjectTables = StorageTables & {
  orgs: { id: string; name: string };
  users: { id: string; email: string; display_name: string };
};

const subjectsDb = (db: Kysely<CoreTables>) => db.$extendTables<SubjectTables>();

const kindOf = (value: string): StorageSubjectKind => {
  if (value === 'org' || value === 'person') return value;
  throw notFound('The organisation or person');
};

const defaultFor = (services: AppServices, kind: StorageSubjectKind): number | null =>
  (kind === 'org' ? services.config.STORAGE_ORG_LIMIT_BYTES : services.config.STORAGE_PERSON_LIMIT_BYTES) ?? null;

/** The names of these subjects (an org's name; a person's name and address), by id; unknown ids are absent. */
async function namesOf(
  db: Kysely<CoreTables>,
  kind: StorageSubjectKind,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const table = subjectsDb(db);
  if (kind === 'org') {
    const rows = await table.selectFrom('orgs').select(['id', 'name']).where('id', 'in', ids).execute();
    return new Map(rows.map((row) => [row.id, row.name]));
  }
  const rows = await table.selectFrom('users').select(['id', 'display_name', 'email']).where('id', 'in', ids).execute();
  return new Map(rows.map((row) => [row.id, `${row.display_name} <${row.email}>`]));
}

/** The subjects with a folder under the root (UUID names only: nothing else is a subject's folder). */
async function foldersOf(root: string, kind: StorageSubjectKind): Promise<string[]> {
  const entries = await readdir(path.join(root, kind), { withFileTypes: true }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  });
  return entries.filter((entry) => entry.isDirectory() && isUuid(entry.name)).map((entry) => entry.name);
}

async function usageViews(
  services: AppServices,
  kind: StorageSubjectKind,
  ids: readonly string[],
): Promise<StorageSubjectUsage[]> {
  const db = services.db;
  const names = await namesOf(db, kind, ids);
  const known = ids.filter((id) => names.has(id));
  const rows =
    known.length === 0
      ? []
      : await subjectsDb(db)
          .selectFrom('storage_limits')
          .select(['subject_id', 'limit_bytes'])
          .where('subject_kind', '=', kind)
          .where('subject_id', 'in', known)
          .execute();
  const set = new Map(rows.map((row) => [row.subject_id, row.limit_bytes ?? null]));
  const root = await resolveRoot(services.config.PROJECTS_ROOT);
  const fallback = defaultFor(services, kind);
  const views = await Promise.all(
    known.map(async (id): Promise<StorageSubjectUsage> => ({
      kind,
      id,
      name: names.get(id) ?? '',
      usedBytes: await bytesUnder(subjectDir(root, { kind, id })),
      limitBytes: set.has(id) ? (set.get(id) ?? null) : fallback,
      limitSource: set.has(id) ? 'set' : 'default',
    })),
  );
  return views.sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

export async function listStorageLimits(
  services: AppServices,
  _principal: Principal,
  kind: StorageSubjectKind,
  q: string | undefined,
): Promise<StorageLimitList> {
  const table = subjectsDb(services.db);
  let ids: string[];
  if (q === undefined) {
    const rows = await table
      .selectFrom('storage_limits')
      .select('subject_id')
      .where('subject_kind', '=', kind)
      .execute();
    const root = await resolveRoot(services.config.PROJECTS_ROOT);
    ids = [...new Set([...rows.map((row) => row.subject_id), ...(await foldersOf(root, kind))])];
  } else {
    const like = `%${q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    ids =
      kind === 'org'
        ? (
            await table
              .selectFrom('orgs')
              .select('id')
              .where('name', 'ilike', like)
              .orderBy(sql`lower(name)`)
              .limit(LIST_LIMIT)
              .execute()
          ).map((row) => row.id)
        : (
            await table
              .selectFrom('users')
              .select('id')
              .where((eb) => eb.or([eb('display_name', 'ilike', like), eb('email', 'ilike', like)]))
              .orderBy(sql`lower(display_name)`)
              .limit(LIST_LIMIT)
              .execute()
          ).map((row) => row.id);
  }
  return {
    kind,
    subjects: (await usageViews(services, kind, ids)).slice(0, LIST_LIMIT),
    defaultLimitBytes: defaultFor(services, kind),
  };
}

/** One subject's view, or `not_found` (an id that is no organisation or person on the server). */
async function usageOf(services: AppServices, kind: StorageSubjectKind, id: string): Promise<StorageSubjectUsage> {
  const [view] = await usageViews(services, kind, isUuid(id) ? [id] : []);
  if (view === undefined) throw notFound(kind === 'org' ? 'The organisation' : 'The person');
  return view;
}

/** Sets (`limitBytes`, null for none) or clears (undefined: back to the default) a subject's limit. */
export async function changeStorageLimit(
  services: AppServices,
  principal: Principal,
  kind: StorageSubjectKind,
  id: string,
  limitBytes: number | null | undefined,
): Promise<StorageSubjectUsage> {
  await usageOf(services, kind, id);
  await setLimit(services.db, principal, { kind, id }, limitBytes, services.now());
  return usageOf(services, kind, id);
}

/** Registers the storage limits' endpoints (the storage module's `routes`). */
export function storageLimitRoutes(routes: Routes, services: AppServices): void {
  routes.add(
    'listStorageLimits',
    { query: storageLimitsQuerySchema, response: storageLimitListSchema, db: 'system' },
    ({ query, ctx }) => listStorageLimits(services, signedIn(ctx), query.kind, query.q),
  );
  routes.add(
    'setStorageLimit',
    { body: setStorageLimitRequestSchema, response: storageSubjectUsageSchema, db: 'system' },
    ({ path, body, ctx }) =>
      changeStorageLimit(services, signedIn(ctx), kindOf(path.kind), path.subjectId, body.limitBytes),
  );
  routes.add('clearStorageLimit', { response: storageSubjectUsageSchema, db: 'system' }, ({ path, ctx }) =>
    changeStorageLimit(services, signedIn(ctx), kindOf(path.kind), path.subjectId, undefined),
  );
}
