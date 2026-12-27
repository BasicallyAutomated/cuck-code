/** Storage limits over HTTP (../../contract/storage-limits.ts): the zod schemas HttpBackend validates answers with. */
import * as z from 'zod';
import type { storageLimitsApi } from '../../contract/index.ts';
import { exactPartial, id } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const storageSubjectKindSchema = z.enum(['org', 'person']);

const search = z.string().trim().min(1).max(200);

/** A limit in bytes: a positive safe integer (the column is a bigint; the app's numbers are doubles). */
const bytes = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

export const storageSubjectUsageSchema = z
  .object({
    kind: storageSubjectKindSchema,
    id,
    name: z.string(),
    usedBytes: z.number().int().nonnegative(),
    limitBytes: bytes.nullable(),
    limitSource: z.enum(['set', 'default']),
  })
  .readonly();

export const storageLimitListSchema = z
  .object({
    kind: storageSubjectKindSchema,
    subjects: z.array(storageSubjectUsageSchema).readonly(),
    defaultLimitBytes: bytes.nullable(),
  })
  .readonly();

export const storageLimitsQuerySchema = z
  .object({ kind: storageSubjectKindSchema, ...exactPartial({ q: search }) })
  .strict();

export const setStorageLimitRequestSchema = z.object({ limitBytes: bytes.nullable() }).strict();

/** A size or count limit: 0 (none) or a positive safe integer. */
const limit = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const uploadLimitShape = {
  uploadMaxBytes: limit,
  storageQuotaBytes: limit,
  importMaxBytes: limit,
  importMaxFiles: limit,
  importDeadlineSeconds: z.number().int().positive().max(31_536_000),
};

export const uploadLimitValuesSchema = z.object(uploadLimitShape).readonly();

export const uploadLimitsSchema = z
  .object({
    effective: uploadLimitValuesSchema,
    defaults: uploadLimitValuesSchema,
    set: z.object(exactPartial(uploadLimitShape)).readonly(),
    canEdit: z.boolean(),
  })
  .readonly();

export const setUploadLimitsRequestSchema = z
  .object(
    exactPartial({
      uploadMaxBytes: limit.nullable(),
      storageQuotaBytes: limit.nullable(),
      importMaxBytes: limit.nullable(),
      importMaxFiles: limit.nullable(),
      importDeadlineSeconds: uploadLimitShape.importDeadlineSeconds.nullable(),
    }),
  )
  .strict();

export const storageLimitsHttp = {
  listStorageLimits: storageLimitListSchema,
  setStorageLimit: storageSubjectUsageSchema,
  clearStorageLimit: storageSubjectUsageSchema,
  getUploadLimits: uploadLimitsSchema,
  setUploadLimits: uploadLimitsSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof storageLimitsApi>;
