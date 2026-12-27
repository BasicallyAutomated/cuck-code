/**
 * Storage limits (A1.5; the kept storage module, server/features/storage/routes.ts): each organisation's and
 * person's use, MEASURED from their project folders, and the limit set on it. A limit with no row is the default
 * (`limitSource: 'default'`); a row may say "no limit" (`limitBytes: null`). Lowering a limit deletes nothing: only new
 * bytes are refused (`quota_exceeded`). Was part of the server admin's contract (./server-admin.ts) until L.11; the
 * paths are unchanged. There is no screen for it in the local app (Intake).
 */
import type { Id } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export type StorageSubjectKind = 'org' | 'person';

export interface StorageSubjectUsage {
  readonly kind: StorageSubjectKind;
  readonly id: Id;
  /** The organisation's name, or the person's name and address. */
  readonly name: string;
  /** Measured from the subject's project folders (regular files; symlinks not followed). */
  readonly usedBytes: number;
  /** Null: no limit. */
  readonly limitBytes: number | null;
  /** `set`: a server admin set it (null included); `default`: the server's default for the kind. */
  readonly limitSource: 'set' | 'default';
}

export interface StorageLimitsQuery {
  readonly kind: StorageSubjectKind;
  /** A name (or a person's address) to find; absent: every subject with a limit set or a project folder. */
  readonly q?: string;
}

export interface StorageLimitList {
  readonly kind: StorageSubjectKind;
  /** At most 50, by name. */
  readonly subjects: readonly StorageSubjectUsage[];
  /** The server default for the kind (STORAGE_ORG_LIMIT_BYTES / STORAGE_PERSON_LIMIT_BYTES); null: none. */
  readonly defaultLimitBytes: number | null;
}

export interface SetStorageLimitRequest {
  /** A positive whole number of bytes, or null for no limit. */
  readonly limitBytes: number | null;
}

/**
 * The upload and import limits (2026-12-10; Settings › Projects & data › Uploads and imports, a server admin's).
 * Sizes in bytes; 0 in a size or a count is no limit. Every upload and import reads them, so a change applies at once.
 */
export interface UploadLimitValues {
  /** The largest one uploaded file may be. */
  readonly uploadMaxBytes: number;
  /** How much all of one organisation's uploads may hold together. */
  readonly storageQuotaBytes: number;
  /** The most one imported project may hold. */
  readonly importMaxBytes: number;
  /** The most files one imported project may hold. */
  readonly importMaxFiles: number;
  /** How long one import may run before it stops (always a limit). */
  readonly importDeadlineSeconds: number;
}

export interface UploadLimits {
  /** What applies now: each one the admin set, else the server's default. */
  readonly effective: UploadLimitValues;
  /** The server's defaults (its settings file), what a limit set back follows. */
  readonly defaults: UploadLimitValues;
  /** Only the ones an admin set. */
  readonly set: Partial<UploadLimitValues>;
  /** Whether this person may change them (an admin of this app). */
  readonly canEdit: boolean;
}

/** Each limit to set (0 = none), null to follow the server's default again; absent: unchanged. */
export type SetUploadLimitsRequest = { readonly [K in keyof UploadLimitValues]?: number | null };

// @gen:types

export const storageLimitsApi = defineApi({
  endpoints: {
    listStorageLimits: endpoint
      .get('/v1/server/storage-limits')
      .query<StorageLimitsQuery>()
      .returns<StorageLimitList>(),
    setStorageLimit: endpoint
      .put('/v1/server/storage-limits/:kind/:subjectId')
      .body<SetStorageLimitRequest>()
      .returns<StorageSubjectUsage>(),
    clearStorageLimit: endpoint.delete('/v1/server/storage-limits/:kind/:subjectId').returns<StorageSubjectUsage>(),
    getUploadLimits: endpoint.get('/v1/server/upload-limits').returns<UploadLimits>(),
    setUploadLimits: endpoint.patch('/v1/server/upload-limits').body<SetUploadLimitsRequest>().returns<UploadLimits>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** Each organisation's or person's storage use and limit. */
    listStorageLimits: (query: StorageLimitsQuery, options?: RequestOptions) =>
      request('listStorageLimits', { query }, options),
    setStorageLimit: (
      kind: StorageSubjectKind,
      subjectId: Id,
      body: SetStorageLimitRequest,
      options?: RequestOptions,
    ) => request('setStorageLimit', { path: { kind, subjectId }, body }, options),
    /** Back to the default. */
    clearStorageLimit: (kind: StorageSubjectKind, subjectId: Id, options?: RequestOptions) =>
      request('clearStorageLimit', { path: { kind, subjectId } }, options),
    /** The upload and import limits, and whether this person may change them. */
    getUploadLimits: (options?: RequestOptions) => request('getUploadLimits', {}, options),
    /** Sets them (an admin of this app only). */
    setUploadLimits: (body: SetUploadLimitsRequest, options?: RequestOptions) =>
      request('setUploadLimits', { body }, options),
    // @gen:client
  }),
});
