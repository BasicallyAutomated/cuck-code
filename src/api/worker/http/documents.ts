/** Documents over HTTP: the zod schemas HttpBackend validates the answers with (each infers its contract type). */
import * as z from 'zod';
import type { documentsApi } from '../../contract/index.ts';
import { count, exactPartial, id, timestamp } from '../schemas.ts';
import { sheetContentSchema } from './sheet.ts';
import type { HttpRoutesFor } from './types.ts';

export const documentKindSchema = z.enum(['markdown', 'sheet']);

export const documentSummarySchema = z
  .object({
    id,
    title: z.string(),
    excerpt: z.string(),
    createdAt: timestamp,
    updatedAt: timestamp,
    version: count,
    kind: documentKindSchema.exactOptional(),
  })
  .readonly();

export const documentListSchema = z.object({ items: z.array(documentSummarySchema).readonly() }).readonly();

export const markdownDocumentSchema = z
  .object({
    id,
    title: z.string(),
    body: z.string(),
    createdAt: timestamp,
    updatedAt: timestamp,
    version: count,
    ...exactPartial({ kind: documentKindSchema, sheet: sheetContentSchema }),
  })
  .readonly();

export const createDocumentRequestSchema = z
  .object({
    title: z.string(),
    body: z.string(),
    ...exactPartial({ kind: documentKindSchema, sheet: sheetContentSchema }),
  })
  .readonly();

export const updateDocumentRequestSchema = z
  .object({ ...exactPartial({ title: z.string(), body: z.string(), sheet: sheetContentSchema }), version: count })
  .readonly();

export const deleteDocumentResultSchema = z.object({ id }).readonly();

export const documentVersionSummarySchema = z
  .object({
    version: count,
    createdAt: timestamp,
    author: z.enum(['user', 'assistant']),
    ...exactPartial({ action: z.enum(['created', 'edited']), summary: z.string() }),
  })
  .readonly();

export const documentVersionListSchema = z
  .object({ documentId: id, items: z.array(documentVersionSummarySchema).readonly() })
  .readonly();

const ASSIST = 'action' as const;
const cellRows = z.array(z.array(z.string()).readonly()).readonly();
const chartType = z.enum(['bar', 'line', 'donut']);

export const sheetAssistRequestSchema = z.discriminatedUnion(ASSIST, [
  z.object({ action: z.literal('explainFormula'), sheetId: id, cell: z.string(), formula: z.string() }).readonly(),
  z
    .object({
      action: z.literal('fillColumn'),
      sheetId: id,
      column: count,
      rows: cellRows,
      inputs: z.array(z.string()).readonly(),
    })
    .readonly(),
  z.object({ action: z.literal('chartRange'), sheetId: id, range: z.string(), rows: cellRows }).readonly(),
]);

export const sheetAssistResultSchema = z.discriminatedUnion(ASSIST, [
  z
    .object({ action: z.literal('explainFormula'), summary: z.string(), steps: z.array(z.string()).readonly() })
    .readonly(),
  z.object({ action: z.literal('fillColumn'), inputs: z.array(z.string()).readonly() }).readonly(),
  z
    .object({
      action: z.literal('chartRange'),
      chart: z.object({ type: chartType, title: z.string() }).readonly(),
    })
    .readonly(),
]);

// @gen:schemas

export const documentsHttp = {
  listDocuments: documentListSchema,
  getDocument: markdownDocumentSchema,
  createDocument: markdownDocumentSchema,
  updateDocument: markdownDocumentSchema,
  deleteDocument: deleteDocumentResultSchema,
  getDocumentVersion: markdownDocumentSchema,
  listDocumentVersions: documentVersionListSchema,
  assistSheet: sheetAssistResultSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof documentsApi>;
