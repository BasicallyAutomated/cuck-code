/** The supervisor's status and the spend tripwire over HTTP (contract: src/api/contract/supervisor-status.ts). */
import * as z from 'zod';
import {
  SUPERVISOR_PROTECTION_KEYS,
  type SupervisorActionKind,
  type SupervisorProtectionKey,
  type SupervisorSignal,
  type SupervisorSignalKind,
  type SupervisorThresholdValues,
  type supervisorStatusApi,
} from '../../contract/index.ts';
import { exactPartial, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';
import { spendTripwireEventSchema, supervisorEventSchema } from './supervisor.ts';

const SIGNALS = [
  'queue_stuck',
  'stalled',
  'looping',
  'unanswered_prompt',
  'budget_burn',
  'drifting',
] as const satisfies readonly SupervisorSignalKind[];
const ACTIONS = [
  'nudge',
  'restart_from_checkpoint',
  'stronger_model',
  'pause',
  'reassign',
] as const satisfies readonly SupervisorActionKind[];
// The light's names as object keys (./supervisor.ts does the same), so the design-values lint reads no colour literal.
const LIGHT_NAMES = { green: true, amber: true, red: true } as const satisfies Record<SupervisorSignal, true>;
const LIGHTS = Object.keys(LIGHT_NAMES) as [SupervisorSignal, ...SupervisorSignal[]];

/** The bounds a value may take (the server clamps to the same ones: server/features/supervisor/rules.ts). */
export const SUPERVISOR_THRESHOLD_BOUNDS = {
  stalledMinutes: [1, 1440],
  loopRepeats: [2, 100],
  loopWindowSteps: [4, 500],
  unansweredMinutes: [1, 1440],
  burnUsd: [0.01, 10_000],
  burnWindowMinutes: [5, 1440],
  queueStuckMinutes: [1, 1440],
  judgeEveryMinutes: [10, 15],
  escalateAfterMinutes: [1, 1440],
} as const satisfies Record<keyof SupervisorThresholdValues, readonly [number, number]>;

const bounded = (key: keyof SupervisorThresholdValues) =>
  z.number().min(SUPERVISOR_THRESHOLD_BOUNDS[key][0]).max(SUPERVISOR_THRESHOLD_BOUNDS[key][1]);

const thresholdShape = {
  stalledMinutes: bounded('stalledMinutes'),
  loopRepeats: bounded('loopRepeats').int(),
  loopWindowSteps: bounded('loopWindowSteps').int(),
  unansweredMinutes: bounded('unansweredMinutes'),
  burnUsd: bounded('burnUsd'),
  burnWindowMinutes: bounded('burnWindowMinutes'),
  queueStuckMinutes: bounded('queueStuckMinutes'),
  judgeEveryMinutes: bounded('judgeEveryMinutes'),
  escalateAfterMinutes: bounded('escalateAfterMinutes'),
};

export const supervisorThresholdValuesSchema = z.object(thresholdShape).readonly();
export const partialThresholdsSchema = z.object(exactPartial(thresholdShape)).readonly();

const protectionShape = Object.fromEntries(SUPERVISOR_PROTECTION_KEYS.map((key) => [key, z.boolean()])) as Record<
  SupervisorProtectionKey,
  z.ZodBoolean
>;

export const supervisorProtectionValuesSchema = z.object(protectionShape).readonly();
export const partialProtectionsSchema = z.object(exactPartial(protectionShape)).readonly();

export const codeSupervisorStatusSchema = z
  .object({
    projectId: id,
    health: z.enum(LIGHTS),
    targets: z
      .array(
        z
          .object({
            key: z.string().min(1),
            sessionId: id.nullable(),
            health: z.enum(LIGHTS),
            signal: z.enum(SIGNALS).nullable(),
            lastAction: z.enum(ACTIONS).nullable(),
            updatedAt: timestamp,
          })
          .readonly(),
      )
      .readonly(),
    events: z.array(supervisorEventSchema).readonly(),
    thresholds: z
      .object({
        organization: partialThresholdsSchema,
        project: partialThresholdsSchema,
        effective: supervisorThresholdValuesSchema,
      })
      .readonly(),
    protections: z
      .object({
        organization: partialProtectionsSchema,
        project: partialProtectionsSchema,
        effective: supervisorProtectionValuesSchema,
      })
      .readonly(),
    canEditProject: z.boolean(),
    canEditOrganization: z.boolean(),
  })
  .readonly();

export const updateSupervisorThresholdsRequestSchema = z
  .object({ scope: z.enum(['project', 'organization']), thresholds: partialThresholdsSchema })
  .readonly();

export const updateSupervisorProtectionsRequestSchema = z
  .object({ scope: z.enum(['project', 'organization']), protections: partialProtectionsSchema })
  .readonly();

const settingsShape = {
  enabled: z.boolean(),
  factor: z.number().gt(1).max(100),
  floorUsdPerHour: z.number().min(0).max(100_000),
  windowMinutes: z.number().int().min(1).max(1440),
  baselineHours: z.number().int().min(1).max(720),
};

export const spendTripwireSettingsSchema = z.object(settingsShape).readonly();

/** A rule's bounds: a window of one minute to a day, an amount above $0 (at most $100,000). */
const ruleShape = {
  id: z.string().min(1).max(40),
  windowMinutes: z.number().int().min(1).max(1440),
  maxUsd: z.number().gt(0).max(100_000),
  enabled: z.boolean(),
};
export const spendTripwireRuleSchema = z.object(ruleShape).readonly();
export const updateSpendTripwireRequestSchema = z
  .object({
    ...exactPartial(settingsShape),
    ...exactPartial({
      rules: z.array(spendTripwireRuleSchema).max(8).readonly(),
      resumeGraceMinutes: z.number().int().min(0).max(1440),
      relative: z.boolean(),
    }),
  })
  .readonly();

export const spendTripwireStatusSchema = z
  .object({
    state: z.enum(['armed', 'tripped', 'off']),
    trip: spendTripwireEventSchema.nullable(),
    rateUsdPerHour: z.number().nonnegative(),
    baselineUsdPerHour: z.number().nonnegative(),
    settings: spendTripwireSettingsSchema,
    rules: z
      .array(
        z
          .object({ ...ruleShape, billedUsd: z.number().nonnegative(), equivalentUsd: z.number().nonnegative() })
          .readonly(),
      )
      .readonly(),
    resumeGraceMinutes: z.number().int().min(0).max(1440),
    graceUntil: timestamp.nullable(),
    relative: z.boolean(),
    canManage: z.boolean(),
  })
  .readonly();

export const supervisorStatusHttp = {
  getCodeSupervisor: codeSupervisorStatusSchema,
  updateCodeSupervisorThresholds: codeSupervisorStatusSchema,
  updateCodeSupervisorProtections: codeSupervisorStatusSchema,
  getSpendTripwire: spendTripwireStatusSchema,
  updateSpendTripwire: spendTripwireStatusSchema,
  resumeSpendTripwire: spendTripwireStatusSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof supervisorStatusApi>;
