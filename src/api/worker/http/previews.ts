/** Previews over HTTP: the zod schemas HttpBackend validates the answers with (each infers its contract type). */
import * as z from 'zod';
import type { previewsApi } from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const port = z.number().int().min(1024).max(65535);
const argv = z.array(z.string().min(1).max(1024)).min(1).max(32).readonly();
const shareMode = z.enum(['private', 'people', 'password', 'public']);
const verdict = z.enum(['page', 'service']);

export const previewShareSchema = z
  .object({
    mode: shareMode,
    people: z.array(z.object({ userId: id, email: z.string(), displayName: z.string() }).readonly()).readonly(),
    hasPassword: z.boolean(),
    link: z.string(),
  })
  .readonly();

export const livePreviewSchema = z
  .object({
    projectId: id,
    port,
    command: argv.nullable(),
    state: z.enum(['stopped', 'starting', 'running']),
    share: previewShareSchema,
    lastActivityAt: timestamp.nullable(),
  })
  .readonly();

const finding = z
  .object({
    code: z.enum([
      'url-worker',
      'shared-array-buffer',
      'indexeddb-open',
      'root-absolute',
      'no-index',
      'indexeddb',
      'service-worker',
      'document-cookie',
      'hub-api',
      'module-worker',
      'local-storage',
    ]),
    severity: z.enum(['blocks', 'warns', 'notes']),
    file: z.string(),
    line: z.number().int().positive().nullable(),
  })
  .readonly();

export const buildCheckSchema = z
  .object({
    dir: z.string(),
    verdict,
    findings: z.array(finding).readonly(),
    files: count,
    bytes: count,
    scanned: count,
    skipped: count,
  })
  .readonly();

export const multiplayerSettingsSchema = z
  .object({
    command: argv,
    port,
    maxPlayers: z.number().int().min(1).max(64),
    timeLimitSeconds: z.number().int().min(5).max(14_400),
    machine: z
      .object({
        machineId: id,
        folder: z
          .string()
          .min(2)
          .max(1000)
          .regex(/^\/[^\0]*$/)
          .refine((folder) => !folder.split('/').includes('..')),
      })
      .readonly()
      .nullable()
      .optional(),
  })
  .readonly();

const multiplayerState = z
  .object({
    running: z.boolean(),
    players: count,
    startedAt: timestamp.nullable(),
    lastEnd: z.enum(['last-leave', 'time-cap', 'exited', 'failed']).nullable(),
    maxPlayers: z.number().int().min(1),
    timeLimitSeconds: z.number().int().min(1),
  })
  .readonly();

export const publishedPageSchema = z
  .object({
    id,
    projectId: id,
    name: z.string(),
    currentVersion: z.number().int().positive().nullable(),
    versions: z
      .array(
        z
          .object({
            version: z.number().int().positive(),
            createdAt: timestamp,
            createdBy: id,
            bytes: count,
            files: count,
            note: z.string().nullable(),
            verdict,
          })
          .readonly(),
      )
      .readonly(),
    share: previewShareSchema,
    multiplayer: multiplayerSettingsSchema.nullable(),
    multiplayerState: multiplayerState.nullable(),
  })
  .readonly();

export const previewsDataSchema = z
  .object({ live: livePreviewSchema.nullable(), pages: z.array(publishedPageSchema).readonly() })
  .readonly();

export const previewOpenSchema = z.object({ url: z.string(), expiresAt: timestamp }).readonly();

export const buildComparisonSchema = z
  .object({
    from: z.number().int().positive(),
    to: z.number().int().positive(),
    added: z.array(z.string()).readonly(),
    removed: z.array(z.string()).readonly(),
    changed: z.array(z.string()).readonly(),
    unchanged: count,
  })
  .readonly();

// Request bodies (the server validates with these).
export const setLivePreviewRequestSchema = z.object({ port, command: argv.nullable() }).readonly();
// A folder relative to the project: not absolute, no NUL (the server confines it by real path too).
const relativeDir = z
  .string()
  .min(1)
  .max(400)
  .regex(/^(?!\/)[^\0]+$/);
export const checkBuildRequestSchema = z.object({ dir: relativeDir }).readonly();
export const publishBuildRequestSchema = z
  .object({
    pageId: id.nullable(),
    dir: relativeDir,
    name: z.string().trim().min(1).max(80),
    note: z.string().max(500).nullable(),
  })
  .readonly();
export const setBuildVersionRequestSchema = z.object({ version: z.number().int().positive() }).readonly();
export const compareBuildsQuerySchema = z
  .object({ from: z.coerce.number().int().positive(), to: z.coerce.number().int().positive() })
  .readonly();
export const setPreviewShareRequestSchema = z
  .object({
    target: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('live'), projectId: id }).readonly(),
      z.object({ kind: z.literal('page'), pageId: id }).readonly(),
    ]),
    mode: shareMode,
    people: z.array(z.email().max(320)).max(100).readonly(),
    password: z.string().min(8).max(200).nullable(),
  })
  .readonly();
export const setMultiplayerRequestSchema = z.object({ settings: multiplayerSettingsSchema.nullable() }).readonly();

export const choiceSetSchema = z
  .object({
    id,
    projectId: id,
    sessionId: id,
    question: z.string(),
    options: z
      .array(
        z
          .object({ id: z.string(), title: z.string(), description: z.string().nullable(), pageId: id.nullable() })
          .readonly(),
      )
      .readonly(),
    status: z.enum(['open', 'picked']),
    pickedOptionId: z.string().nullable(),
    pickedAt: timestamp.nullable(),
    createdAt: timestamp,
    canPick: z.boolean(),
  })
  .readonly();
export const pickChoiceRequestSchema = z.object({ optionId: z.string().min(1).max(20) }).readonly();

// @gen:schemas

export const previewsHttp = {
  getPreviews: previewsDataSchema,
  setLivePreview: livePreviewSchema,
  openLivePreview: previewOpenSchema,
  stopLivePreview: livePreviewSchema,
  restartLivePreview: livePreviewSchema,
  openFilesPreview: previewOpenSchema,
  checkBuild: buildCheckSchema,
  publishBuild: publishedPageSchema,
  setBuildVersion: publishedPageSchema,
  compareBuilds: buildComparisonSchema,
  setPreviewShare: previewShareSchema,
  setMultiplayer: publishedPageSchema,
  openBuild: previewOpenSchema,
  getChoices: choiceSetSchema,
  pickChoice: choiceSetSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof previewsApi>;
