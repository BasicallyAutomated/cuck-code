/** Legacy project import over HTTP: the zod schemas HttpBackend validates with (each infers its contract type). */
import * as z from 'zod';
import { CODE_PROJECT_SCOPES, SAFETY_LICENCE_CLASSES, type importsApi } from '../../contract/index.ts';
import { MAX_GOVERNANCE_BLOCKS } from '../../contract/data-trail.ts';
import { count, cursorPageSchema, id, timestamp } from '../schemas.ts';
import { codeImportHarnessResultSchema, harnessImportSourceIdSchema } from './chat-harnesses.ts';
import { governanceBlockInputSchema } from './data-trail.ts';
import { codeImportAnalysisSchema, codeImportReportSchema, codeImportSecretFindingSchema } from './imports-report.ts';
import type { HttpRoutesFor } from './types.ts';

const scope = z.enum(CODE_PROJECT_SCOPES);
const phase = z.enum([
  'queued',
  'fetching',
  'staging',
  'secrets',
  'history',
  'inventory',
  'analysis',
  'done',
  'failed',
]);
const status = z.enum(['queued', 'running', 'done', 'partial', 'failed']);
const errorCode = z.enum([
  'unsafe_archive',
  'archive_bomb',
  'archive_too_large',
  'source_refused',
  'source_unavailable',
  'over_budget',
  'quota_exceeded',
  'safety_blocked',
  'failed',
]);
const commandKind = z.enum(['install', 'build', 'test', 'run', 'dev', 'lint']);

/** At most this many projects in one bulk import, and files in one browser folder. */
export const MAX_IMPORT_PROJECTS = 20;
export const MAX_FOLDER_FILES = 20_000;

export const codeImportSourceSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('folder'),
      files: z
        .array(z.object({ path: z.string().min(1).max(4096), uploadId: id }).readonly())
        .min(1)
        .max(MAX_FOLDER_FILES)
        .readonly(),
    })
    .readonly(),
  z.object({ kind: z.literal('zip'), uploadId: id }).readonly(),
  z.object({ kind: z.literal('git'), url: z.string().min(1).max(2048) }).readonly(),
  z.object({ kind: z.literal('serverPath'), path: z.string().min(1).max(4096) }).readonly(),
  z.object({ kind: z.literal('workerPath'), machineId: id, path: z.string().min(1).max(4096) }).readonly(),
  z
    .object({
      kind: z.literal('harness'),
      harness: harnessImportSourceIdSchema,
      project: z.string().min(1).max(500),
      chats: z.array(z.string().min(1).max(500)).min(1).max(200).readonly().exactOptional(),
    })
    .readonly(),
]);

/** The blocks chosen on the form (A2d.3): the project blocks' own grammar and cap. */
export const codeImportBlocksSchema = z.array(governanceBlockInputSchema).max(MAX_GOVERNANCE_BLOCKS).readonly();

export const createCodeImportRequestSchema = z
  .object({
    projects: z
      .array(
        z
          .object({
            name: z.string().min(1).max(120),
            scope: scope.exactOptional(),
            source: codeImportSourceSchema,
            blocks: codeImportBlocksSchema.exactOptional(),
            analysis: z.boolean().exactOptional(),
          })
          .readonly(),
      )
      .min(1)
      .max(MAX_IMPORT_PROJECTS)
      .readonly(),
  })
  .readonly();

const named = z.string().min(1);

export const codeImportInventorySchema = z
  .object({
    languages: z.array(z.object({ name: named, files: count, bytes: count }).readonly()).readonly(),
    frameworks: z.array(z.object({ name: named, source: named }).readonly()).readonly(),
    manifests: z.array(named).readonly(),
    commands: z.array(z.object({ kind: commandKind, command: named, source: named }).readonly()).readonly(),
    entryPoints: z.array(named).readonly(),
    size: z.object({ files: count, bytes: count, lines: count }).readonly(),
    git: z
      .object({
        commits: count,
        firstCommitAt: timestamp.nullable(),
        lastCommitAt: timestamp.nullable(),
        branches: count,
        contributors: z.array(z.object({ name: z.string(), commits: count }).readonly()).readonly(),
      })
      .readonly()
      .nullable(),
    ci: z.array(named).readonly(),
    docker: z.array(named).readonly(),
    envVarNames: z.array(z.object({ name: named, source: named }).readonly()).readonly(),
    licence: z
      .object({ spdx: z.string().nullable(), files: z.array(named).readonly(), declared: z.string().nullable() })
      .readonly(),
    otherTools: z.array(z.object({ tool: named, path: named }).readonly()).readonly(),
  })
  .readonly();

export const codeImportItemSchema = z
  .object({
    id,
    name: named,
    scope,
    sourceKind: z.enum(['folder', 'zip', 'git', 'serverPath', 'workerPath', 'hub', 'harness']),
    sourceLabel: z.string(),
    projectId: id.nullable(),
    phase,
    filesDone: count,
    filesTotal: count.nullable(),
    bytesDone: count,
    bytesTotal: count.nullable(),
    ignored: count,
    history: z.enum(['kept', 'imported', 'pending']).nullable(),
    historyNote: z.string().nullable(),
    error: z
      .object({
        code: errorCode,
        message: z.string(),
        licences: z.array(z.enum(SAFETY_LICENCE_CLASSES)).min(1).readonly().exactOptional(),
      })
      .readonly()
      .nullable(),
    inventory: codeImportInventorySchema.nullable(),
    secrets: z.array(codeImportSecretFindingSchema).readonly().nullable(),
    analysis: codeImportAnalysisSchema.nullable(),
    reimportOf: id.nullable(),
    blocks: codeImportBlocksSchema.exactOptional(),
    harness: codeImportHarnessResultSchema.exactOptional(),
  })
  .readonly();

export const codeImportJobSchema = z
  .object({
    id,
    status,
    budget: z.object({ maxFiles: count, maxBytes: count, deadlineSeconds: count }).readonly(),
    items: z.array(codeImportItemSchema).readonly(),
    createdAt: timestamp,
    updatedAt: timestamp,
    finishedAt: timestamp.nullable(),
  })
  .readonly();

export const codeImportPageSchema = cursorPageSchema(codeImportJobSchema);

export const reimportCodeProjectRequestSchema = z.object({ source: codeImportSourceSchema }).readonly();

export const importsHttp = {
  createCodeImport: codeImportJobSchema,
  getCodeImport: codeImportJobSchema,
  listCodeImports: codeImportPageSchema,
  getCodeImportReport: codeImportReportSchema,
  decideCodeImportSection: codeImportReportSchema,
  reimportCodeProject: codeImportJobSchema,
  importCodeProjectAnyway: codeImportJobSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof importsApi>;
