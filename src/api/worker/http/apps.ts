/**
 * Apps over HTTP: the zod schemas HttpBackend validates the answers with (each infers its contract type). An app
 * document is checked by the contract's own validator (`validateAppDocument`, the rules a server applies too) rather
 * than a second copy of them in zod; its JSON Schema (derived from the same spec table) documents it in OpenAPI.
 */
import * as z from 'zod';
import {
  appDocumentJsonSchema,
  validateAppDocument,
  type AppAuthor,
  type AppDocument,
  type AppKind,
  type AppVisibility,
  type appsApi,
} from '../../contract/index.ts';
import { count, exactPartial, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const ENUMS = {
  kind: ['blocks', 'code'] as const satisfies readonly AppKind[],
  visibility: ['private', 'link'] as const satisfies readonly AppVisibility[],
  author: ['user', 'assistant'] as const satisfies readonly AppAuthor[],
} as const;

/** Where the document's JSON Schema sits in docs/openapi.json (its `$defs` are reached through it). */
const OPENAPI = { documentDefs: '#/components/schemas/AppDocument/$defs' } as const;

/** A document the validator accepts (its JSON Schema in OpenAPI comes from the same spec table). */
export const appDocumentSchema = z
  .custom<AppDocument>((value) => validateAppDocument(value).ok)
  .meta(appDocumentJsonSchema({ defs: OPENAPI.documentDefs }));

const summaryShape = {
  id,
  title: z.string(),
  description: z.string(),
  kind: z.enum(ENUMS.kind),
  owner: z.object({ id, displayName: z.string() }).readonly(),
  visibility: z.enum(ENUMS.visibility),
  version: count,
  createdAt: timestamp,
  updatedAt: timestamp,
};

export const appSummarySchema = z.object(summaryShape).readonly();

export const appListSchema = z.object({ items: z.array(appSummarySchema).readonly() }).readonly();

export const appShareSchema = z.object({ token: z.string().min(1), createdAt: timestamp }).readonly();

export const appUsageSchema = z
  .object({ records: z.record(z.string(), count).readonly(), dataBytes: count, storageKeys: count })
  .readonly();

export const appSchema = z
  .object({
    ...summaryShape,
    document: appDocumentSchema,
    share: appShareSchema.nullable(),
    canEdit: z.boolean(),
    usage: appUsageSchema,
  })
  .readonly();

export const deleteAppResultSchema = z.object({ id }).readonly();

export const appVersionSummarySchema = z
  .object({
    version: count,
    createdAt: timestamp,
    author: z.enum(ENUMS.author),
    summary: z.string(),
    ...exactPartial({ restoredFrom: count }),
  })
  .readonly();

export const appVersionListSchema = z
  .object({ appId: id, items: z.array(appVersionSummarySchema).readonly() })
  .readonly();

export const appFieldValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export const appDataRecordSchema = z
  .object({ id, values: z.record(z.string(), appFieldValueSchema).readonly(), createdAt: timestamp })
  .readonly();

export const appRecordListSchema = z
  .object({ collectionId: z.string().min(1), items: z.array(appDataRecordSchema).readonly() })
  .readonly();

export const deleteAppRecordResultSchema = z.object({ id }).readonly();

export const clearAppCollectionResultSchema = z.object({ collectionId: z.string().min(1), deleted: count }).readonly();

export const appStorageSchema = z
  .object({ appId: id, entries: z.record(z.string(), z.string()).readonly() })
  .readonly();

export const askAppAssistantResultSchema = z.object({ text: z.string() }).readonly();

export const appProxyFetchResultSchema = z
  .object({ status: z.number().int().min(100).max(599), contentType: z.string(), body: z.string() })
  .readonly();

// @gen:schemas

export const appsHttp = {
  listApps: appListSchema,
  getApp: appSchema,
  createApp: appSchema,
  updateApp: appSchema,
  deleteApp: deleteAppResultSchema,
  listAppVersions: appVersionListSchema,
  restoreAppVersion: appSchema,
  listAppRecords: appRecordListSchema,
  createAppRecord: appDataRecordSchema,
  deleteAppRecord: deleteAppRecordResultSchema,
  clearAppCollection: clearAppCollectionResultSchema,
  publishApp: appSchema,
  unpublishApp: appSchema,
  getAppStorage: appStorageSchema,
  setAppStorageItem: appStorageSchema,
  askAppAssistant: askAppAssistantResultSchema,
  proxyAppFetch: appProxyFetchResultSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof appsApi>;
