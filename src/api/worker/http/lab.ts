/** Lab over HTTP. */
import * as z from 'zod';
import type { LabCaseStatus, LabExperimentStatus, LabTraceStatus, labApi } from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import { statWidgetSchema, timeSeriesWidgetSchema } from './widgets.ts';
import type { HttpRoutesFor } from './types.ts';

const ENUMS = {
  traceStatus: ['ok', 'slow', 'error'] as const satisfies readonly LabTraceStatus[],
  experimentStatus: ['draft', 'running', 'paused', 'complete'] as const satisfies readonly LabExperimentStatus[],
  caseStatus: ['passed', 'failed', 'skipped'] as const satisfies readonly LabCaseStatus[],
} as const;

export const labTraceSchema = z
  .object({
    id,
    title: z.string(),
    model: z.string(),
    status: z.enum(ENUMS.traceStatus),
    latencyMs: count,
    tokens: count,
    startedAt: timestamp,
  })
  .readonly();

export const labExperimentSchema = z
  .object({
    id,
    name: z.string(),
    description: z.string(),
    status: z.enum(ENUMS.experimentStatus),
    enabled: z.boolean(),
    rollout: z.number().min(0).max(1),
    owner: z.string(),
    updatedAt: timestamp,
  })
  .readonly();

export const labExperimentPatchSchema = z.object({ enabled: z.boolean() }).readonly();

export const labRunSchema = z
  .object({
    id,
    suiteId: id,
    finishedAt: timestamp,
    durationMs: count,
    cases: z
      .array(
        z
          .object({
            id,
            name: z.string(),
            status: z.enum(ENUMS.caseStatus),
            durationMs: count,
            message: z.string().exactOptional(),
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();

export const labSuiteSchema = z
  .object({ id, name: z.string(), description: z.string(), caseCount: count, lastRun: labRunSchema.nullable() })
  .readonly();

export const labSnapshotSchema = z
  .object({
    updatedAt: timestamp,
    stats: z.array(statWidgetSchema).readonly(),
    investigate: z.object({ latency: timeSeriesWidgetSchema, traces: z.array(labTraceSchema).readonly() }).readonly(),
    experiments: z.array(labExperimentSchema).readonly(),
    suites: z.array(labSuiteSchema).readonly(),
  })
  .readonly();

// @gen:schemas

export const labHttp = {
  getLab: labSnapshotSchema,
  updateLabExperiment: labExperimentSchema,
  runLabSuite: labRunSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof labApi>;
