/** Machines over HTTP: the zod schemas HttpBackend validates the answers with (each infers its contract type). */
import * as z from 'zod';
import type { fleetApi } from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import { fleetPolicyDataSchema, fleetPolicyDryRunSchema } from './fleet-policy.ts';
import {
  fleetIdleAlarmSchema,
  fleetInversionSchema,
  fleetMachineNoteSchema,
  fleetNoteHistorySchema,
  fleetOrphanSchema,
  fleetPrioritySchema,
  fleetSlotsSchema,
  fleetWaitReasonSchema,
} from './fleet-ops.ts';
import type { HttpRoutesFor } from './types.ts';

const priority = fleetPrioritySchema;
const bytes = z.number().int().nonnegative();
const cores = z.number().positive().max(1024);
const request = z.object({ memoryBytes: bytes, cores: z.number().nonnegative() }).readonly();

const percent = z.number().nonnegative().max(100);
const waitReason = fleetWaitReasonSchema;
const endReason = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('thrash-killed'),
      capBytes: bytes.nullable(),
      stalledPercent: percent,
      windowSeconds: count,
    })
    .readonly(),
  z.object({ kind: z.literal('oom-killed'), capBytes: bytes, usedBytes: bytes.nullable() }).readonly(),
  z.object({ kind: z.literal('idle-stopped'), idleSeconds: count }).readonly(),
  z.object({ kind: z.literal('exec-timeout'), limitSeconds: count }).readonly(),
  z.object({ kind: z.literal('pressure-stopped'), someAvg10: percent }).readonly(),
  z.object({ kind: z.literal('stopped-by'), by: z.enum(['person', 'agent']) }).readonly(),
  z.object({ kind: z.literal('orphan-stopped'), graceSeconds: count }).readonly(),
]);
const level = z.enum(['hard', 'weak', 'none']);
const enforcement = z.object({ memory: level, cpu: level, pids: level, gpu: level }).readonly();
const eventKind = z.enum([
  'admitted',
  'waited',
  'ended',
  'killed',
  'paused',
  'resumed',
  'reservation',
  'schedule',
  'pressure',
  'frozen',
  'thawed',
  'stopped',
  'control-missing',
  'spilled',
  'idle-alarm',
  'inversion',
  'orphaned',
]);

export const fleetReservationSchema = z
  .object({ memoryBytes: bytes.positive(), cores, maxJobs: z.number().int().positive().max(1000) })
  .readonly();

export const fleetScheduleSchema = z
  .object({
    timeZone: z.string().min(1).max(64),
    windows: z
      .array(
        z
          .object({
            id: z.string().min(1).max(40),
            days: z.array(z.number().int().min(1).max(7)).min(1).max(7).readonly(),
            startMinute: z.number().int().min(0).max(1439),
            endMinute: z.number().int().min(1).max(1440),
            reservation: fleetReservationSchema,
          })
          .readonly(),
      )
      .max(24)
      .readonly(),
  })
  .readonly();

export const fleetMachineSchema = z
  .object({
    id,
    label: z.string(),
    isHub: z.boolean(),
    online: z.boolean(),
    engine: z
      .object({
        engine: z.enum(['docker', 'podman']),
        version: z.string(),
        mode: z.enum(['rootful', 'rootless']),
        runtime: z.string(),
        cpuCap: z.boolean(),
        notes: z.array(z.string()).readonly(),
      })
      .readonly()
      .nullable(),
    cores: z.number().nonnegative().nullable(),
    memory: z.object({ totalBytes: bytes, appBytes: bytes, otherBytes: bytes, freeBytes: bytes }).readonly().nullable(),
    pressure: z
      .object({ someAvg10: z.number().nonnegative(), fullAvg10: z.number().nonnegative() })
      .readonly()
      .nullable(),
    reservation: fleetReservationSchema.nullable(),
    baseReservation: fleetReservationSchema.nullable(),
    schedule: fleetScheduleSchema.nullable(),
    activeWindowId: z.string().nullable(),
    pressureStep: z.enum(['normal', 'tight', 'shedding', 'stopped']),
    enforcement: enforcement.nullable(),
    gpus: z
      .array(z.object({ index: count, name: z.string(), totalBytes: bytes, usedBytes: bytes }).readonly())
      .readonly(),
    history: z
      .array(
        z
          .object({
            at: timestamp,
            appBytes: bytes,
            otherBytes: bytes,
            reservedBytes: bytes,
            someAvg10: percent.nullable(),
          })
          .readonly(),
      )
      .readonly(),
    events: z
      .array(
        z
          .object({
            at: timestamp,
            kind: eventKind,
            jobId: id.nullable(),
            detail: z.record(z.string(), z.union([z.string(), z.number(), z.null()])).readonly(),
          })
          .readonly(),
      )
      .readonly(),
    reserved: z.object({ memoryBytes: bytes, cores: z.number().nonnegative(), jobs: count }).readonly(),
    paused: z.boolean(),
    jobs: z
      .array(
        z
          .object({
            id,
            label: z.string(),
            projectId: id.nullable(),
            sessionId: id.nullable(),
            containment: z.enum(['sandbox', 'direct', 'full']),
            frozen: z.boolean(),
            priority,
            request,
            admittedAt: timestamp,
            memoryBytes: bytes.nullable(),
          })
          .readonly(),
      )
      .readonly(),
    queue: z
      .array(
        z
          .object({
            id,
            label: z.string(),
            priority,
            request,
            position: z.number().int().positive(),
            ahead: count,
            reason: waitReason,
            since: timestamp,
          })
          .readonly(),
      )
      .readonly(),
    recent: z.array(z.object({ id, label: z.string(), end: endReason, at: timestamp }).readonly()).readonly(),
    notes: z.array(fleetMachineNoteSchema).readonly().optional(),
    features: z.array(z.string()).readonly().optional(),
    slots: fleetSlotsSchema.optional(),
  })
  .readonly();

export const fleetDataSchema = z
  .object({
    machines: z.array(fleetMachineSchema).readonly(),
    queue: z
      .array(
        z
          .object({
            id,
            label: z.string(),
            priority,
            request,
            gpu: z.boolean(),
            position: z.number().int().positive(),
            machineId: id.nullable(),
            reason: waitReason,
            since: timestamp,
          })
          .readonly(),
      )
      .readonly(),
    historySince: timestamp,
    generatedAt: timestamp,
    alarms: z.array(fleetIdleAlarmSchema).readonly().optional(),
    inversions: z.array(fleetInversionSchema).readonly().optional(),
    orphans: z.array(fleetOrphanSchema).readonly().optional(),
  })
  .readonly();

export const setFleetReservationRequestSchema = z.object({ reservation: fleetReservationSchema.nullable() }).readonly();

export const setFleetScheduleRequestSchema = z.object({ schedule: fleetScheduleSchema.nullable() }).readonly();
export const setFleetPausedRequestSchema = z.object({ paused: z.boolean() }).readonly();

// @gen:schemas

export const fleetHttp = {
  getFleet: fleetDataSchema,
  setFleetReservation: fleetMachineSchema,
  setFleetSchedule: fleetMachineSchema,
  setFleetPaused: fleetMachineSchema,
  stopFleetJob: fleetMachineSchema,
  getFleetPolicy: fleetPolicyDataSchema,
  previewFleetPolicy: fleetPolicyDryRunSchema,
  setFleetPolicy: fleetPolicyDataSchema,
  addFleetNote: fleetMachineNoteSchema,
  editFleetNote: fleetMachineNoteSchema,
  removeFleetNote: fleetMachineSchema,
  getFleetNoteHistory: fleetNoteHistorySchema,
  setFleetSlots: fleetMachineSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof fleetApi>;
