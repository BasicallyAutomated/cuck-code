/** Files over HTTP: the zod schemas HttpBackend validates the answers with (each infers its contract type). */
import * as z from 'zod';
import type { FileEntryKind, FileSort, filesApi } from '../../contract/index.ts';
import { count, cursorPageSchema, id, nullSchema, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const KINDS = ['folder', 'file'] as const satisfies readonly FileEntryKind[];

const fileEntryShape = {
  id,
  kind: z.enum(KINDS),
  name: z.string().min(1),
  parentId: id.nullable(),
  mimeType: z.string().min(1).nullable(),
  sizeBytes: count.nullable(),
  url: z.string().min(1).nullable(),
  width: count.nullable(),
  height: count.nullable(),
  itemCount: count.nullable(),
  ownerId: id,
  ownerName: z.string(),
  createdAt: timestamp,
  updatedAt: timestamp,
};

export const fileEntrySchema = z.object(fileEntryShape).readonly();

export const filePageSchema = cursorPageSchema(fileEntrySchema);

export const folderRefSchema = z.object({ id, name: z.string() }).readonly();

export const fileDetailsSchema = z
  .object({ ...fileEntryShape, ancestors: z.array(folderRefSchema).readonly() })
  .readonly();

export const renameFileRequestSchema = z.object({ name: z.string() }).readonly();

export const createFolderRequestSchema = z.object({ name: z.string(), parentId: id.nullable() }).readonly();

export const createFileRequestSchema = z.object({ attachmentId: id, folderId: id.nullable() }).readonly();

const SORTS = ['name', 'updated', 'size'] as const satisfies readonly FileSort[];

/**
 * listFiles' filters (ListFilesQuery without the page query, which servers parse their own way). In a query string
 * `flat` arrives as the text `true` / `false`.
 */
export const fileListFilterSchema = z
  .object({
    folderId: id.exactOptional(),
    q: z.string().exactOptional(),
    sort: z.enum(SORTS).exactOptional(),
    ownerId: id.exactOptional(),
    flat: z.union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')]).exactOptional(),
  })
  .readonly();

// @gen:schemas

export const filesHttp = {
  listFiles: filePageSchema,
  getFile: fileDetailsSchema,
  renameFile: fileEntrySchema,
  deleteFile: nullSchema,
  createFolder: fileEntrySchema,
  createFile: fileEntrySchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof filesApi>;
