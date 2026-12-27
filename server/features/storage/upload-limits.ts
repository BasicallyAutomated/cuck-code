/**
 * The upload and import limits (2026-12-10
 * leaving a setting in a file; src/api/contract/storage-limits.ts › UploadLimits). A server admin sets them in Settings ›
 * Projects & data › Uploads and imports; each one not set follows this server's default (its settings file:
 * UPLOAD_MAX_BYTES, STORAGE_QUOTA_BYTES, IMPORT_MAX_BYTES, IMPORT_MAX_FILES, IMPORT_DEADLINE_SECONDS). 0 in a size or a
 * count is no limit. The uploads (../uploads/module.ts) and every import (../imports/budget.ts) read `uploadLimitsOf`
 * each time, so a change applies at once, with no restart. One row (`server_upload_limits`, migration 0002).
 */
import type { Kysely } from 'kysely';
import type { SetUploadLimitsRequest, UploadLimits, UploadLimitValues } from '../../../src/api/contract/index.ts';
import { setUploadLimitsRequestSchema, uploadLimitsSchema } from '../../../src/api/worker/http/storage-limits.ts';
import { isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import type { ServerConfig } from '../../core/config.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden } from '../../core/errors.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type UploadLimitTables = {
  server_upload_limits: {
    id: string;
    // A bigint: Postgres answers a string, SQLite a number.
    upload_max_bytes: number | string | null;
    storage_quota_bytes: number | string | null;
    import_max_bytes: number | string | null;
    import_max_files: number | string | null;
    import_deadline_seconds: number | string | null;
    set_by: string | null;
    set_at: Date;
  };
};

const limitsDb = (db: Kysely<CoreTables>) => db.$extendTables<UploadLimitTables>();

/** Each limit and its column. */
const COLUMNS = {
  uploadMaxBytes: 'upload_max_bytes',
  storageQuotaBytes: 'storage_quota_bytes',
  importMaxBytes: 'import_max_bytes',
  importMaxFiles: 'import_max_files',
  importDeadlineSeconds: 'import_deadline_seconds',
} as const satisfies Record<keyof UploadLimitValues, keyof UploadLimitTables['server_upload_limits']>;

const KEYS = Object.keys(COLUMNS) as (keyof UploadLimitValues)[];

/** This server's defaults (its settings file). */
export const defaultUploadLimits = (config: ServerConfig): UploadLimitValues => ({
  uploadMaxBytes: config.UPLOAD_MAX_BYTES,
  storageQuotaBytes: config.STORAGE_QUOTA_BYTES,
  importMaxBytes: config.IMPORT_MAX_BYTES,
  importMaxFiles: config.IMPORT_MAX_FILES,
  importDeadlineSeconds: config.IMPORT_DEADLINE_SECONDS,
});

/** The limits an admin set (none when the row cannot be read: the defaults then hold, and the failure is logged). */
async function setLimits(services: AppServices): Promise<Partial<UploadLimitValues>> {
  const row = await limitsDb(services.db)
    .selectFrom('server_upload_limits')
    .selectAll()
    .where('id', '=', 'server')
    .executeTakeFirst()
    .catch((error: unknown) => {
      services.log.warn({ err: error }, 'storage: the upload limits were not read; the defaults hold');
      return undefined;
    });
  const set: Partial<Record<keyof UploadLimitValues, number>> = {};
  if (row === undefined) return set;
  for (const key of KEYS) {
    const value = row[COLUMNS[key]];
    if (value !== null) set[key] = Number(value);
  }
  return set;
}

/** What applies now: each limit an admin set, else this server's default. */
export async function uploadLimitsOf(services: AppServices): Promise<UploadLimitValues> {
  return { ...defaultUploadLimits(services.config), ...(await setLimits(services)) };
}

export async function readUploadLimits(services: AppServices, principal: Principal): Promise<UploadLimits> {
  const defaults = defaultUploadLimits(services.config);
  const set = await setLimits(services);
  return { effective: { ...defaults, ...set }, defaults, set, canEdit: isServerAdmin(principal) };
}

/** Sets the limits the request names (null: back to the default); an admin of this app only. */
export async function saveUploadLimits(
  services: AppServices,
  principal: Principal,
  request: SetUploadLimitsRequest,
): Promise<UploadLimits> {
  if (!isServerAdmin(principal)) throw forbidden('Only an admin of this app changes the upload and import limits.');
  const values: Partial<Record<(typeof COLUMNS)[keyof UploadLimitValues], number | null>> = {};
  for (const key of KEYS) {
    const value = request[key];
    if (value !== undefined) values[COLUMNS[key]] = value;
  }
  if (Object.keys(values).length > 0) {
    const at = services.now();
    await limitsDb(services.db)
      .insertInto('server_upload_limits')
      .values({ id: 'server', ...values, set_by: principal.userId, set_at: at })
      .onConflict((conflict) => conflict.column('id').doUpdateSet({ ...values, set_by: principal.userId, set_at: at }))
      .execute();
  }
  return readUploadLimits(services, principal);
}

/** The two endpoints (the storage module's routes). */
export function uploadLimitRoutes(routes: Routes, services: AppServices): void {
  routes.add('getUploadLimits', { response: uploadLimitsSchema, db: 'system' }, ({ ctx }) =>
    readUploadLimits(services, signedIn(ctx)),
  );
  routes.add(
    'setUploadLimits',
    { body: setUploadLimitsRequestSchema, response: uploadLimitsSchema, db: 'system' },
    ({ body, ctx }) => saveUploadLimits(services, signedIn(ctx), body),
  );
}
