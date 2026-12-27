/** The fleet policy over HTTP: the zod schemas HttpBackend validates the answers with (each infers its contract type). */
import * as z from 'zod';
import { count, id, timestamp } from '../schemas.ts';

const bytes = z.number().int().nonnegative();
const waitReason = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('turn') }).readonly(),
  z.object({ kind: z.literal('paused') }).readonly(),
  z.object({ kind: z.literal('jobs'), running: count, maxJobs: count }).readonly(),
  z.object({ kind: z.literal('memory'), reservedBytes: bytes, reservationBytes: bytes }).readonly(),
  z
    .object({
      kind: z.literal('cores'),
      reservedCores: z.number().nonnegative(),
      reservationCores: z.number().nonnegative(),
    })
    .readonly(),
  z.object({ kind: z.literal('pressure'), someAvg10: z.number().nonnegative().max(100) }).readonly(),
  z.object({ kind: z.literal('free'), availableBytes: bytes }).readonly(),
  z.object({ kind: z.literal('unreadable') }).readonly(),
  z
    .object({
      kind: z.literal('needs'),
      need: z.enum(['unreported', 'os', 'arch', 'gpu', 'vram', 'feature']),
      wanted: z.string(),
    })
    .readonly(),
  z.object({ kind: z.literal('idle'), unknown: z.boolean() }).readonly(),
  z.object({ kind: z.literal('tag'), tag: z.string(), why: z.enum(['untargetable', 'window']) }).readonly(),
  z.object({ kind: z.literal('reserve'), slot: z.enum(['kept', 'interactive']), held: count }).readonly(),
]);

export const changeWindowSchema = z
  .object({
    timeZone: z.string().min(1).max(64),
    days: z.array(z.number().int().min(1).max(7)).min(1).max(7).readonly(),
    startMinute: z.number().int().min(0).max(1439),
    endMinute: z.number().int().min(1).max(1440),
  })
  .readonly();

export const changeRuleSchema = z
  .object({
    id: z.string().min(1).max(40),
    tag: z.string().min(1).max(30),
    requires: z.enum(['ask', 'window']),
    window: changeWindowSchema.nullable(),
  })
  .readonly();

const capabilities = z
  .object({
    os: z.string(),
    osVersion: z.string().nullable(),
    arch: z.string(),
    cores: count,
    memoryBytes: bytes,
    gpus: z
      .array(
        z
          .object({
            vendor: z.enum(['nvidia', 'amd', 'intel', 'apple', 'other']),
            name: z.string(),
            vramBytes: bytes.nullable(),
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();

export const fleetPolicyDataSchema = z
  .object({
    machines: z
      .array(
        z
          .object({
            id,
            label: z.string(),
            online: z.boolean(),
            tags: z.array(z.string()).readonly(),
            idleOnly: z.boolean(),
            minIdleSeconds: count,
            away: z.boolean().nullable(),
            capabilities: capabilities.nullable(),
            asks: z.boolean(),
            features: z.array(z.string()).readonly().optional(),
          })
          .readonly(),
      )
      .readonly(),
    rules: z.array(changeRuleSchema).readonly(),
    knownTags: z.array(z.string()).readonly(),
    generatedAt: timestamp,
  })
  .readonly();

export const fleetPolicyChangeRequestSchema = z
  .object({
    machineId: id.nullable(),
    tags: z.array(z.string().max(40)).max(16).readonly().optional(),
    idleOnly: z.boolean().optional(),
    minIdleSeconds: z.number().int().min(30).max(86_400).optional(),
    features: z.array(z.string().max(40)).max(16).readonly().optional(),
    rules: z.array(changeRuleSchema).max(32).readonly().optional(),
  })
  .readonly();

export const fleetPolicyDryRunSchema = z
  .object({
    applied: z.literal(false),
    machineId: id.nullable(),
    problem: z.string().nullable(),
    running: z
      .array(
        z
          .object({
            jobId: id,
            label: z.string(),
            machineId: id,
            effects: z.array(z.enum(['keeps-running', 'now-asks'])).readonly(),
          })
          .readonly(),
      )
      .readonly(),
    queued: z
      .array(
        z
          .object({
            jobId: id,
            label: z.string(),
            before: z.array(id).readonly(),
            after: z.array(id).readonly(),
            effect: z.enum(['moves', 'waits', 'unblocked']),
            reason: waitReason.nullable(),
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();
