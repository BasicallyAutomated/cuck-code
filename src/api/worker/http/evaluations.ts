/** Evaluations and learned routing over HTTP: the zod schemas HttpBackend validates answers with, and the requests. */
import * as z from 'zod';
import type { evaluationsApi } from '../../contract/index.ts';
import { id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const EVALUATION_TRIGGERS = [
  'chain-changed',
  'ladder-changed',
  'catalogue-changed',
  'new-model',
  'manual',
] as const;
export const EVALUATION_RUN_STATES = ['running', 'done', 'failed'] as const;
export const EVALUATED_MODEL_STATUSES = ['trusted', 'held'] as const;
const TIERS = ['fast', 'standard', 'strong', 'frontier'] as const;

const modelId = z.string().min(1).max(200);
const kind = z.string().min(1).max(40);
const rate = z.number().min(0).max(1);

const taskResultSchema = z
  .object({ taskId: z.string().min(1).max(80), kind, passed: z.boolean(), detail: z.string().max(500) })
  .readonly();

export const evaluationRunSchema = z
  .object({
    id,
    modelId,
    suiteVersion: z.string().min(1).max(20),
    trigger: z.enum(EVALUATION_TRIGGERS),
    state: z.enum(EVALUATION_RUN_STATES),
    passed: z.number().int().min(0),
    total: z.number().int().min(0),
    score: rate.nullable(),
    baseline: rate.nullable(),
    verdict: z.enum(EVALUATED_MODEL_STATUSES).nullable(),
    startedAt: timestamp,
    finishedAt: timestamp.nullable(),
    error: z.string().max(500).nullable(),
    results: z.array(taskResultSchema).max(50).readonly(),
  })
  .readonly();

export const evaluatedModelSchema = z
  .object({
    modelId,
    tier: z.enum(TIERS).nullable(),
    status: z.enum(EVALUATED_MODEL_STATUSES),
    score: rate,
    baseline: rate.nullable(),
    suiteVersion: z.string().min(1).max(20),
    accepted: z.boolean(),
    updatedAt: timestamp,
  })
  .readonly();

export const modelEvaluationsSchema = z
  .object({
    suiteVersion: z.string().min(1).max(20),
    tasks: z
      .array(z.object({ id: z.string().min(1).max(80), kind, title: z.string().min(1).max(200) }).readonly())
      .readonly(),
    floor: rate,
    models: z.array(evaluatedModelSchema).readonly(),
    runs: z.array(evaluationRunSchema).max(50).readonly(),
    canManage: z.boolean(),
    pending: z.array(modelId).readonly(),
    callsPerModel: z.number().int().min(0),
    autoRun: z.boolean(),
  })
  .readonly();

export const runModelEvaluationsRequestSchema = z
  .object({ modelId: modelId.exactOptional(), changed: z.boolean().exactOptional() })
  .readonly();
export const acceptEvaluatedModelRequestSchema = z.object({ modelId }).readonly();

export const routingStatsCellSchema = z
  .object({
    subject: z.string().min(1).max(200),
    modelId,
    entryId: z.string().min(1).max(40).nullable(),
    taskKind: kind,
    tasks: z.number().int().min(1),
    successes: z.number().int().min(0),
    failures: z.number().int().min(0),
    rate,
    costUsd: z.number().min(0).nullable(),
    unpricedTasks: z.number().int().min(0),
  })
  .readonly();

export const routingStatsSchema = z
  .object({
    cells: z.array(routingStatsCellSchema).readonly(),
    starts: z
      .array(
        z
          .object({ taskKind: kind, entryId: z.string().min(1).max(40).nullable(), reason: z.string().max(300) })
          .readonly(),
      )
      .readonly(),
    held: z.array(modelId).readonly(),
    minTasks: z.number().int().min(1),
    threshold: rate,
    costShown: z.boolean(),
  })
  .readonly();

export const routingStatsQuerySchema = z.object({ taskKind: kind.exactOptional() }).readonly();

export const evaluationsHttp = {
  listModelEvaluations: modelEvaluationsSchema,
  runModelEvaluations: modelEvaluationsSchema,
  acceptEvaluatedModel: modelEvaluationsSchema,
  getRoutingStats: routingStatsSchema,
} satisfies HttpRoutesFor<typeof evaluationsApi>;
