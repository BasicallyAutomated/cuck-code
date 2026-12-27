/** The dependency watch over HTTP (contract: src/api/contract/dependency-watch.ts; A5.12). */
import * as z from 'zod';
import type { dependencyWatchApi } from '../../contract/index.ts';
import { id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const codeDependencyChangeSchema = z
  .object({
    name: z.string(),
    from: z.string(),
    to: z.string(),
    reason: z.enum(['advisory', 'release']),
    advisories: z.array(z.string()).readonly(),
  })
  .readonly();

export const codeDependencyOfferSchema = z
  .object({
    id,
    projectId: id,
    branch: z.string(),
    state: z.enum(['offered', 'held']),
    changes: z.array(codeDependencyChangeSchema).readonly(),
    message: z.string().nullable(),
    definitionVersion: z.number().int().nullable(),
    createdAt: timestamp,
  })
  .readonly();

export const codeDependencyWatchSchema = z
  .object({
    projectId: id,
    scheduleId: id.nullable(),
    cron: z.string().nullable(),
    lastRunAt: timestamp.nullable(),
    offers: z.array(codeDependencyOfferSchema).readonly(),
  })
  .readonly();

export const setCodeDependencyWatchRequestSchema = z
  .object({ on: z.boolean(), cron: z.string().trim().min(9).max(100).optional() })
  .readonly();

export const dependencyWatchHttp = {
  getCodeDependencyWatch: codeDependencyWatchSchema,
  setCodeDependencyWatch: codeDependencyWatchSchema,
  runCodeDependencyWatch: codeDependencyWatchSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof dependencyWatchApi>;
