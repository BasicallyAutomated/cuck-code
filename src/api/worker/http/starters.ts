/** Starters and galleries over HTTP (A5.8): the zod schemas HttpBackend validates the answers with. */
import * as z from 'zod';
import { CODE_STARTER_KINDS, CODE_STARTER_LEVELS, type startersApi } from '../../contract/index.ts';
import { id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const level = z.enum(CODE_STARTER_LEVELS);
const kind = z.enum(CODE_STARTER_KINDS);
/** The server's own limits (server/features/starters/types.ts): 200 files, 2 MB in all. */
const starterPath = z.string().min(1).max(500);

export const codeStarterFileSchema = z.object({ path: starterPath, content: z.string().max(2_000_000) }).readonly();

export const codeStarterSummarySchema = z
  .object({
    id,
    level,
    kind,
    title: z.string(),
    description: z.string(),
    tags: z.array(z.string()).readonly(),
    paths: z.array(z.string()).readonly(),
    hasInstructions: z.boolean(),
    builtIn: z.boolean(),
    updatedAt: timestamp,
  })
  .readonly();

export const codeStarterGallerySchema = z
  .object({
    starters: z.array(codeStarterSummarySchema).readonly(),
    canPublish: z.object({ hub: z.boolean(), org: z.boolean(), personal: z.boolean() }).readonly(),
  })
  .readonly();

export const codeStarterGalleryQuerySchema = z
  .object({ level: level.optional(), kind: kind.optional(), search: z.string().max(200).optional() })
  .readonly();

export const publishCodeStarterRequestSchema = z
  .object({
    level,
    kind,
    title: z.string().min(1).max(120),
    description: z.string().max(2_000),
    instructions: z.string().max(200_000),
    files: z.array(codeStarterFileSchema).max(200).readonly(),
    tags: z.array(z.string().min(1).max(40)).max(20).readonly(),
  })
  .readonly();

export const startFromCodeStarterRequestSchema = z.object({ name: z.string().min(1).max(120) }).readonly();

export const codeStarterStartedSchema = z.object({ projectId: id, files: z.array(z.string()).readonly() }).readonly();

// @gen:schemas

export const startersHttp = {
  listCodeStarters: codeStarterGallerySchema,
  publishCodeStarter: codeStarterSummarySchema,
  startFromCodeStarter: codeStarterStartedSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof startersApi>;
