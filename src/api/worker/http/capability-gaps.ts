/** Missing-tool reports over HTTP: the zod schemas HttpBackend validates the answer with (each infers its contract type). */
import * as z from 'zod';
import type { capabilityGapsApi } from '../../contract/index.ts';
import { id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const capabilityGapSchema = z
  .object({
    id,
    wanted: z.string(),
    blockedBy: z.string(),
    reports: z.number().int().min(1),
    firstSeenAt: timestamp,
    lastSeenAt: timestamp,
  })
  .readonly();

export const capabilityGapSummarySchema = z
  .object({
    weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    distinctGaps: z.number().int().min(0),
    newGaps: z.number().int().min(0),
    people: z.number().int().min(0),
    reports: z.number().int().min(0),
    top: z.array(z.object({ wanted: z.string(), reports: z.number().int().min(1) }).readonly()).readonly(),
  })
  .readonly();

export const capabilityGapsReportSchema = z
  .object({
    gaps: z.array(capabilityGapSchema).readonly(),
    people: z.number().int().min(0),
    summary: capabilityGapSummarySchema.nullable(),
  })
  .readonly();

export const capabilityGapsHttp = {
  getCapabilityGaps: capabilityGapsReportSchema,
} satisfies HttpRoutesFor<typeof capabilityGapsApi>;
