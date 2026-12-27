/**
 * The fleet board's operations view over HTTP (src/api/contract/fleet-ops.ts; ledger A3.25–A3.28): the zod schemas
 * HttpBackend validates the answers with. The wait reason lives here so ./fleet.ts and the operations shapes share it.
 */
import * as z from 'zod';
import { count, id, timestamp } from '../schemas.ts';

export const fleetPrioritySchema = z.enum(['unblocking', 'interactive', 'unattended', 'background']);
const bytes = z.number().int().nonnegative();
const percent = z.number().nonnegative().max(100);

export const fleetWaitReasonSchema = z.discriminatedUnion('kind', [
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
  z.object({ kind: z.literal('pressure'), someAvg10: percent }).readonly(),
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

const author = z.object({ id, name: z.string(), ai: z.boolean() }).readonly();

export const fleetMachineNoteSchema = z
  .object({
    id,
    machineId: id,
    body: z.string().min(1).max(2000),
    author,
    createdAt: timestamp,
    revision: z.number().int().positive(),
    updatedAt: timestamp,
    updatedBy: author,
  })
  .readonly();

export const fleetNoteHistorySchema = z
  .object({
    note: fleetMachineNoteSchema,
    revisions: z
      .array(
        z
          .object({ revision: z.number().int().positive(), body: z.string(), editedBy: author, editedAt: timestamp })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();

export const addFleetNoteRequestSchema = z.object({ body: z.string().min(1).max(2000) }).readonly();
export const editFleetNoteRequestSchema = z
  .object({ body: z.string().min(1).max(2000), revision: z.number().int().positive() })
  .readonly();

export const fleetSlotsSchema = z.object({ kept: count, interactive: count, set: z.boolean() }).readonly();
export const setFleetSlotsRequestSchema = z
  .object({
    slots: z
      .object({ kept: z.number().int().min(0).max(64), interactive: z.number().int().min(0).max(64) })
      .readonly()
      .nullable(),
  })
  .readonly();

const blocker = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pinned'), to: id, stated: z.string().nullable() }).readonly(),
  z.object({ kind: z.literal('not-opted-in') }).readonly(),
  z.object({ kind: z.literal('gate'), reason: fleetWaitReasonSchema }).readonly(),
  z.object({ kind: z.literal('too-big') }).readonly(),
  z.object({ kind: z.literal('none') }).readonly(),
]);

export const fleetIdleAlarmSchema = z
  .object({
    jobId: id,
    label: z.string(),
    priority: fleetPrioritySchema,
    sessionId: id.nullable(),
    since: timestamp,
    waitingOn: id.nullable(),
    reason: fleetWaitReasonSchema,
    idle: z
      .array(z.object({ machineId: id, label: z.string(), blockers: z.array(blocker).readonly() }).readonly())
      .readonly(),
    spillsAt: timestamp.nullable(),
  })
  .readonly();

const inversionJob = z.object({ id, label: z.string(), priority: fleetPrioritySchema }).readonly();
export const fleetInversionSchema = z
  .object({ machineId: id, waiting: inversionJob, holder: inversionJob, since: timestamp })
  .readonly();

export const fleetOrphanSchema = z
  .object({
    jobId: id,
    machineId: id,
    label: z.string(),
    serves: z.enum(['result', 'owner']),
    orphanedAt: timestamp,
    outcome: z.enum(['finishing', 'finished', 'stopping', 'stopped', 'stop-failed', 'reattached']),
    outcomeAt: timestamp,
    graceEndsAt: timestamp.nullable(),
    logRef: z.string().nullable(),
  })
  .readonly();
