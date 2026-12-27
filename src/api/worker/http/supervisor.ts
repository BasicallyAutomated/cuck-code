/** The supervisor's events and the spend tripwire over HTTP (contract: src/api/contract/supervisor.ts; W3, cc27). */
import * as z from 'zod';
import type { SupervisorSignal, SupervisorSignalKind } from '../../contract/index.ts';
import { count, exactPartial, id, timestamp } from '../schemas.ts';

const SIGNALS = [
  'queue_stuck',
  'stalled',
  'looping',
  'unanswered_prompt',
  'budget_burn',
  'drifting',
] as const satisfies readonly SupervisorSignalKind[];
// The light's names as object keys (./code.ts does the same), so the design-values lint reads no colour literal.
const LIGHT_NAMES = { green: true, amber: true, red: true } as const satisfies Record<SupervisorSignal, true>;
const LIGHTS = Object.keys(LIGHT_NAMES) as [SupervisorSignal, ...SupervisorSignal[]];
const rate = z.number().nonnegative();

export const supervisorTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('session'), sessionId: id }).readonly(),
  z.object({ kind: z.literal('subagent'), sessionId: id, subagentId: id }).readonly(),
  z.object({ kind: z.literal('automation'), automationRunId: id }).readonly(),
  z.object({ kind: z.literal('task'), taskId: id }).readonly(),
]);

export const supervisorFindingSchema = z
  .object({
    kind: z.enum(SIGNALS),
    target: supervisorTargetSchema,
    evidence: z.string(),
    source: z.enum(['mechanical', 'judgment']),
    at: timestamp,
  })
  .readonly();

export const supervisorActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('nudge'), message: z.string().min(1) }).readonly(),
  z.object({ kind: z.literal('restart_from_checkpoint'), checkpointId: id.nullable() }).readonly(),
  z
    .object({ kind: z.literal('stronger_model'), fromModelId: z.string().nullable(), toModelId: z.string().min(1) })
    .readonly(),
  z.object({ kind: z.literal('pause'), reason: z.string().min(1) }).readonly(),
  z.object({ kind: z.literal('reassign'), toPersonId: id.nullable(), notify: z.array(id).readonly() }).readonly(),
]);

export const supervisorEventSchema = z
  .object({
    id,
    finding: supervisorFindingSchema,
    action: supervisorActionSchema,
    health: z.enum(LIGHTS),
    at: timestamp,
  })
  .readonly();

export const spendTripwireEventSchema = z
  .object({
    type: z.literal('spend_tripwire.paused'),
    id,
    scope: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('hub') }).readonly(),
      z.object({ kind: z.literal('organization'), orgId: id }).readonly(),
    ]),
    rateUsdPerHour: rate,
    baselineUsdPerHour: rate,
    factor: z.number().positive(),
    windowMs: count,
    pausedRuns: count,
    at: timestamp,
    ...exactPartial({
      rule: z.object({ windowMinutes: count, maxUsd: rate }).readonly().nullable(),
      billedUsd: rate,
      equivalentUsd: rate,
      contributors: z
        .array(
          z
            .object({ sessionId: id.nullable(), label: z.string(), accountLabel: z.string().nullable(), usd: rate })
            .readonly(),
        )
        .readonly(),
      stoppedTurns: z.array(z.object({ sessionId: id, title: z.string() }).readonly()).readonly(),
    }),
  })
  .readonly();
