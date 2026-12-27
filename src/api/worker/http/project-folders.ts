/** Project folders over HTTP: the zod schemas HttpBackend validates the answer with (each infers its contract type). */
import * as z from 'zod';
import { PROJECT_LAYOUT_KINDS, type projectFoldersApi } from '../../contract/index.ts';
import { id, timestamp } from '../schemas.ts';
import { codeProjectSchema, codeSessionSchema } from './code.ts';
import { PERMISSION_MODES } from '../../../../packages/tool-host/src/protocol/permissions.ts';
import type { HttpRoutesFor } from './types.ts';

const kind = z.enum(PROJECT_LAYOUT_KINDS);

export const projectFolderWriteSchema = z
  .object({
    id,
    sessionId: id,
    userId: id,
    tool: z.string().min(1).max(40),
    path: z.string().min(1).max(4096),
    reason: z.string().max(400).nullable(),
    outcome: z.enum(['written', 'failed', 'refused_no_permission', 'refused_no_reason']),
    at: timestamp,
  })
  .readonly();

export const projectFolderStraySchema = z
  .object({
    id,
    sessionId: id,
    userId: id,
    path: z.string().min(1).max(4096),
    via: z.enum(['watch', 'declared']),
    reason: z.string().max(400).nullable(),
    sizeBytes: z.number().int().min(0),
    seenAt: timestamp,
    machine: z.string().min(1).max(200),
    actionable: z.boolean(),
    suggestedKind: kind,
  })
  .readonly();

export const projectFolderBoardSchema = z
  .object({
    projectId: id,
    folders: z
      .object({
        repository: z.string(),
        plan: z.string(),
        note: z.string(),
        artifact: z.string(),
        output: z.string(),
        scratch: z.string(),
      })
      .readonly(),
    scratchRetentionDays: z.number().int().min(1).max(365),
    folder: z.string().nullable(),
    viewerId: id,
    mayWriteOutside: z.boolean(),
    canManage: z.boolean(),
    strays: z.array(projectFolderStraySchema).readonly(),
    writes: z.array(projectFolderWriteSchema).readonly(),
  })
  .readonly();

export const moveProjectFolderStrayRequestSchema = z
  .object({
    targetProjectId: id.optional(),
    kind: z.enum(['repository', 'plan', 'note', 'artifact', 'output']).optional(),
  })
  .readonly();

export const setProjectOutsideWriterRequestSchema = z.object({ allowed: z.boolean() }).readonly();

export const startScratchCodeSessionRequestSchema = z
  .object({
    title: z.string().exactOptional(),
    permissionMode: z.enum(PERMISSION_MODES).exactOptional(),
    toolHost: z.enum(['server', 'client']),
  })
  .readonly();

export const scratchCodeSessionSchema = z.object({ project: codeProjectSchema, session: codeSessionSchema }).readonly();

export const scratchProjectListSchema = z.object({ projects: z.array(codeProjectSchema).readonly() }).readonly();

export const promoteScratchProjectRequestSchema = z.object({ name: z.string().min(1).max(200) }).readonly();

export const renameProjectFolderRequestSchema = z.object({ name: z.string().trim().min(1).max(200) }).readonly();

export const projectFoldersHttp = {
  getProjectFolderBoard: projectFolderBoardSchema,
  moveProjectFolderStray: projectFolderBoardSchema,
  deleteProjectFolderStray: projectFolderBoardSchema,
  setProjectOutsideWriter: projectFolderBoardSchema,
  startScratchCodeSession: scratchCodeSessionSchema,
  listScratchProjects: scratchProjectListSchema,
  promoteScratchProject: codeProjectSchema,
  renameProjectFolder: projectFolderBoardSchema,
} satisfies HttpRoutesFor<typeof projectFoldersApi>;
