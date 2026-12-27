/** Shared memory over HTTP: the zod schemas HttpBackend validates the answers with (each infers its contract type). */
import * as z from 'zod';
import type {
  SharedMemoryAnchorKind,
  SharedMemoryKind,
  SharedMemorySourceKind,
  SharedMemoryStatus,
  memoryApi,
} from '../../contract/index.ts';
import { areaPath, exactPartial, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const KINDS = ['fact', 'preference', 'procedure', 'tool'] as const satisfies readonly SharedMemoryKind[];
const STATUSES = ['review', 'published', 'superseded', 'forgotten'] as const satisfies readonly SharedMemoryStatus[];
const ANCHORS = ['person', 'project', 'organization', 'machine'] as const satisfies readonly SharedMemoryAnchorKind[];
const SOURCES = [
  'person',
  'tool-result',
  'file',
  'web-page',
  'model',
] as const satisfies readonly SharedMemorySourceKind[];
const CHANGES = ['create', 'edit', 'recategorize', 'supersede', 'merge', 'publish', 'forget', 'pin', 'unpin'] as const;
const ACTORS = ['person', 'ai', 'system'] as const;

export const MEMORY_TEXT_MAX = 500;

export const sharedMemorySchema = z
  .object({
    id,
    anchor: z.object({ kind: z.enum(ANCHORS), id }).readonly(),
    kind: z.enum(KINDS),
    text: z.string().min(1).max(MEMORY_TEXT_MAX),
    area: areaPath.nullable(),
    status: z.enum(STATUSES),
    sourceKind: z.enum(SOURCES),
    confidence: z.number().min(0).max(1),
    toolName: z.string().min(1).nullable(),
    supersededBy: id.nullable(),
    learnedFrom: id.nullable(),
    canEdit: z.boolean(),
    pinned: z.boolean(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .readonly();

export const sharedMemoryCountsSchema = z
  .object({
    published: z.number().int().nonnegative(),
    review: z.number().int().nonnegative(),
    superseded: z.number().int().nonnegative(),
    forgotten: z.number().int().nonnegative(),
  })
  .readonly();

export const sharedMemoryPinsSchema = z
  .object({
    pinned: z.number().int().nonnegative(),
    inBlock: z.number().int().nonnegative(),
    budgetChars: z.number().int().nonnegative(),
    usedChars: z.number().int().nonnegative(),
  })
  .readonly();

export const sharedMemoryPageSchema = z
  .object({
    memories: z.array(sharedMemorySchema).readonly(),
    next: z.string().min(1).nullable(),
    counts: sharedMemoryCountsSchema,
    pins: sharedMemoryPinsSchema,
    profile: z.string().nullable(),
  })
  .readonly();

export const sharedMemoryRevisionSchema = z
  .object({
    id,
    change: z.enum(CHANGES),
    actorKind: z.enum(ACTORS),
    before: z.string().nullable(),
    after: z.string().nullable(),
    at: timestamp,
  })
  .readonly();

export const sharedMemoryDetailSchema = z
  .object({ memory: sharedMemorySchema, revisions: z.array(sharedMemoryRevisionSchema).readonly() })
  .readonly();

/** A list query as it arrives in a URL: every value is text, so `limit` is coerced. */
export const listSharedMemoriesQuerySchema = z
  .object({
    ...exactPartial({
      scope: z.literal('mine'),
      anchorKind: z.enum(ANCHORS),
      anchorId: id,
      kind: z.enum(KINDS),
      status: z.enum(STATUSES),
      q: z.string().min(1).max(200),
      pinned: z.union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')]),
      limit: z.coerce.number().int().min(1).max(100),
      after: z.string().min(1).max(200),
    }),
  })
  .readonly();

export const createSharedMemoryRequestSchema = z
  .object({
    text: z.string().trim().min(1).max(MEMORY_TEXT_MAX),
    kind: z.enum(KINDS),
    scope: z.enum(ANCHORS),
    ...exactPartial({
      projectId: id,
      machineId: id,
      area: areaPath,
      toolName: z.string().min(1).max(100),
      pinned: z.boolean(),
    }),
  })
  .readonly();

export const editSharedMemoryRequestSchema = z
  .object({
    ...exactPartial({
      text: z.string().trim().min(1).max(MEMORY_TEXT_MAX),
      kind: z.enum(KINDS),
      pinned: z.boolean(),
    }),
  })
  .readonly();

export const decideSharedMemoryRequestSchema = z.object({ decision: z.enum(['publish', 'reject']) }).readonly();

export const memoryHttp = {
  listSharedMemories: sharedMemoryPageSchema,
  getSharedMemory: sharedMemoryDetailSchema,
  createSharedMemory: sharedMemorySchema,
  updateSharedMemory: sharedMemorySchema,
  forgetSharedMemory: sharedMemorySchema,
  decideSharedMemory: sharedMemorySchema,
} satisfies HttpRoutesFor<typeof memoryApi>;
