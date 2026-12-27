/** The progress board over HTTP: the zod schemas HttpBackend validates answers with, and the server's query and body. */
import * as z from 'zod';
import type { progressApi } from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const blockKind = z.enum(['person', 'question', 'machine', 'lane', 'gate', 'other']);

export const progressCountsSchema = z.object({ done: count, left: count, blocked: count, total: count }).readonly();

const group = z.object({ key: z.string(), label: z.string(), counts: progressCountsSchema }).readonly();

export const progressPlanRefSchema = z.object({ path: z.string().min(1).max(500), title: z.string() }).readonly();

const blocker = z
  .object({
    kind: blockKind,
    text: z.string(),
    ref: z.string().nullable(),
    state: z.string().nullable(),
    resolved: z.boolean(),
  })
  .readonly();

const line = z
  .object({
    id: z.string(),
    title: z.string(),
    wave: z.string().nullable(),
    phase: z.string(),
    blockers: z.array(blocker).readonly(),
  })
  .readonly();

const lane = z
  .object({
    laneId: id,
    title: z.string(),
    branch: z.string(),
    status: z.string(),
    lines: z.array(z.string()).readonly(),
    sessionIds: z.array(id).readonly(),
    currentStep: z.string().nullable(),
    lastActivityAt: timestamp.nullable(),
    quiet: z.boolean(),
  })
  .readonly();

const question = z
  .object({
    batchId: id,
    questionId: z.string(),
    sessionId: id,
    question: z.string(),
    assumption: z.string(),
    options: z.array(z.object({ id: z.string(), label: z.string(), recommended: z.boolean() }).readonly()).readonly(),
    recommended: z.string().nullable(),
    blocking: z.boolean(),
    unblocks: z.array(z.object({ id: z.string(), title: z.string() }).readonly()).readonly(),
  })
  .readonly();

export const progressBoardSchema = z
  .object({
    plan: progressPlanRefSchema,
    totals: progressCountsSchema,
    waves: z.array(group).readonly(),
    phases: z.array(group).readonly(),
    lanes: z.array(lane).readonly(),
    lanesAvailable: z.boolean(),
    blocked: z.array(line).readonly(),
    questions: z.array(question).readonly(),
    queue: z.object({ queued: count, running: count }).readonly().nullable(),
    quietAfterMinutes: count,
    generatedAt: timestamp,
  })
  .readonly();

export const progressViewSchema = z
  .object({ plans: z.array(progressPlanRefSchema).readonly(), board: progressBoardSchema.nullable() })
  .readonly();

export const progressQuerySchema = z.object({ plan: z.string().min(1).max(500).optional() });

export const answerProgressQuestionRequestSchema = z
  .object({
    plan: z.string().min(1).max(500),
    batchId: id,
    questionId: z.string().min(1).max(200),
    optionIds: z.array(z.string().min(1).max(200)).max(6).readonly(),
    text: z.string().max(2000).nullable(),
  })
  .readonly();

// @gen:schemas

export const progressHttp = {
  getCodeProgress: progressViewSchema,
  answerCodeProgressQuestion: progressViewSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof progressApi>;
