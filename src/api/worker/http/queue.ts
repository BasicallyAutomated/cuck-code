/** Queued agent runs and why they wait, over HTTP (contract: src/api/contract/queue.ts; W3, lane cc27). */
import * as z from 'zod';
import type { QueuedRunState } from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';

const RUN_STATES = [
  'queued',
  'running',
  'parked',
  'resumed',
  'failed',
  'done',
] as const satisfies readonly QueuedRunState[];

const money = z.number().nonnegative();

export const parkReasonSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('budget'), spentUsd: money, capUsd: money }).readonly(),
  z.object({ kind: z.literal('strict_pool_used_up'), poolId: id, until: timestamp.nullable() }).readonly(),
  z.object({ kind: z.literal('account_limit'), accountId: id, until: timestamp.nullable() }).readonly(),
  z.object({ kind: z.literal('waiting_on_person'), attentionId: id, personId: id.nullable() }).readonly(),
  z.object({ kind: z.literal('machine_busy'), machineId: id.nullable(), position: count.nullable() }).readonly(),
]);

export const queuedRunWorkSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('turn'), sessionId: id }).readonly(),
  z.object({ kind: z.literal('subagent'), sessionId: id, parentSessionId: id }).readonly(),
  z.object({ kind: z.literal('automation_step'), automationRunId: id, stepId: id }).readonly(),
]);

export const queuedRunSchema = z
  .object({
    id,
    projectId: id,
    work: queuedRunWorkSchema,
    state: z.enum(RUN_STATES),
    parked: parkReasonSchema.nullable(),
    priority: z.number().int(),
    attempts: count,
    checkpoint: z.string().nullable(),
    error: z.string().nullable(),
    enqueuedAt: timestamp,
    updatedAt: timestamp,
  })
  .readonly()
  .refine((run) => (run.state === 'parked') === (run.parked !== null), {
    message: 'a parked run carries its reason, and only a parked run does' as const,
    path: ['parked' as const],
  });
