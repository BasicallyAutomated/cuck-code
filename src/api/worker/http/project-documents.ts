/** Project memory documents over HTTP (contract: src/api/contract/project-documents.ts). */
import * as z from 'zod';
import { PROJECT_DOCUMENT_KINDS, type projectDocumentsApi } from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

/** The longest document the server keeps (a handoff is a page or two; a plan a few). */
export const PROJECT_DOCUMENT_MAX_CHARS = 64_000;

export const projectDocumentKindSchema = z.enum(PROJECT_DOCUMENT_KINDS);

const versionInfo = {
  version: z.number().int().positive(),
  authorKind: z.enum(['agent', 'person']),
  authorId: id.nullable(),
  sessionId: id.nullable(),
  createdAt: timestamp,
};

export const projectDocumentVersionInfoSchema = z.object(versionInfo).readonly();

export const projectDocumentVersionSchema = z
  .object({ ...versionInfo, body: z.string().max(PROJECT_DOCUMENT_MAX_CHARS) })
  .readonly();

export const projectDocumentsSchema = z
  .object({
    projectId: id,
    documents: z
      .array(
        z
          .object({
            kind: projectDocumentKindSchema,
            current: projectDocumentVersionInfoSchema.nullable(),
            excerpt: z.string(),
          })
          .readonly(),
      )
      .readonly(),
    canEdit: z.boolean(),
  })
  .readonly();

export const projectDocumentDetailSchema = z
  .object({
    projectId: id,
    kind: projectDocumentKindSchema,
    current: projectDocumentVersionSchema.nullable(),
    versions: z.array(projectDocumentVersionInfoSchema).readonly(),
    canEdit: z.boolean(),
  })
  .readonly();

export const updateProjectDocumentRequestSchema = z
  .object({ body: z.string().max(PROJECT_DOCUMENT_MAX_CHARS), baseVersion: count.nullable() })
  .readonly();

export const projectDocumentsHttp = {
  listCodeProjectDocuments: projectDocumentsSchema,
  getCodeProjectDocument: projectDocumentDetailSchema,
  getCodeProjectDocumentVersion: projectDocumentVersionSchema,
  updateCodeProjectDocument: projectDocumentDetailSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof projectDocumentsApi>;
