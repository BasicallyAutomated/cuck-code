/** Scheduled and looping tasks over HTTP (contract: src/api/contract/schedules.ts; A5.5). */
import * as z from 'zod';
import { CODE_LOOP_STOPS, CODE_SCHEDULE_KINDS, CODE_SCHEDULE_MODES, type schedulesApi } from '../../contract/index.ts';
import { count, id, nullSchema, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const codeScheduleHoursSchema = z
  .object({
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7).readonly(),
    fromHour: z.number().int().min(0).max(23),
    toHour: z.number().int().min(1).max(24),
  })
  .readonly();

export const codeScheduleSchema = z
  .object({
    id,
    projectId: id,
    kind: z.enum(CODE_SCHEDULE_KINDS),
    prompt: z.string(),
    cron: z.string(),
    utcOffsetMinutes: z.number().int(),
    businessHours: codeScheduleHoursSchema.nullable(),
    mode: z.enum(CODE_SCHEDULE_MODES),
    enabled: z.boolean(),
    runs: count,
    maxRuns: count.nullable(),
    lastSlotAt: timestamp.nullable(),
    createdAt: timestamp,
  })
  .readonly();

export const codeScheduleRunSchema = z
  .object({ id, scheduleId: id, slotAt: timestamp, sessionId: id.nullable(), firedAt: timestamp })
  .readonly();

export const codeSchedulesSchema = z
  .object({ schedules: z.array(codeScheduleSchema).readonly(), runs: z.array(codeScheduleRunSchema).readonly() })
  .readonly();

export const createCodeScheduleRequestSchema = z
  .object({
    prompt: z.string().trim().min(1).max(4_000),
    cron: z.string().trim().min(9).max(100),
    utcOffsetMinutes: z.number().int().min(-840).max(840).optional(),
    businessHours: codeScheduleHoursSchema.nullable().optional(),
    maxRuns: z.number().int().min(1).max(10_000).nullable().optional(),
    mode: z.enum(CODE_SCHEDULE_MODES).optional(),
  })
  .readonly();

export const codeLoopSchema = z
  .object({
    id,
    sessionId: id,
    prompt: z.string(),
    until: z.string().nullable(),
    maxIterations: count,
    iterations: count,
    state: z.enum(['running', 'done']),
    stoppedBy: z.enum(CODE_LOOP_STOPS).nullable(),
    detail: z.string().nullable(),
    startedAt: timestamp,
    endedAt: timestamp.nullable(),
  })
  .readonly();

export const codeSessionLoopSchema = z.object({ loop: codeLoopSchema.nullable() }).readonly();

export const startCodeLoopRequestSchema = z.object({ text: z.string().trim().min(1).max(4_100) }).readonly();

export const schedulesHttp = {
  getCodeSchedules: codeSchedulesSchema,
  createCodeSchedule: codeScheduleSchema,
  deleteCodeSchedule: nullSchema,
  getCodeSessionLoop: codeSessionLoopSchema,
  startCodeSessionLoop: codeSessionLoopSchema,
  stopCodeSessionLoop: codeSessionLoopSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof schedulesApi>;
