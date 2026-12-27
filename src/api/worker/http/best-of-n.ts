/** Best-of-N over HTTP (A5.9): the zod schemas HttpBackend validates answers with, and the server's input. */
import * as z from 'zod';
import { BEST_OF_N_ATTEMPT_STATUSES, type bestOfNApi } from '../../contract/best-of-n.ts';
import { id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const usd = z.number().nonnegative();
const reason = z.enum(['hard', 'failed_attempt']);

const attemptCard = z
  .object({
    id,
    label: z.string(),
    model: z.string().nullable(),
    branch: z.string(),
    status: z.enum(BEST_OF_N_ATTEMPT_STATUSES),
    spentUsd: usd,
    verdict: z.enum(['pending', 'passed', 'failed']),
    reasons: z.array(z.string()).readonly(),
    recommended: z.boolean(),
  })
  .readonly();

export const bestOfNRunCardSchema = z
  .object({
    id,
    taskTitle: z.string(),
    reason,
    status: z.enum(['running', 'awaiting_pick', 'picked', 'closed']),
    capUsd: usd,
    spentUsd: usd,
    attempts: z.array(attemptCard).readonly(),
    pickedAttemptId: id.nullable(),
    cleanupAt: timestamp.nullable(),
  })
  .readonly();

export const bestOfNRunListSchema = z.object({ data: z.array(bestOfNRunCardSchema).readonly() }).readonly();

export const bestOfNApproachSchema = z
  .object({
    label: z.string().trim().min(1).max(80),
    model: z.string().min(1).max(200).nullable(),
    instructions: z.string().max(20_000),
  })
  .readonly();

export const openBestOfNRunRequestSchema = z
  .object({
    task: z
      .object({
        id: z.string().min(1).max(200),
        title: z.string().trim().min(1).max(300),
        instructions: z.string().max(50_000),
      })
      .readonly(),
    reason,
    approaches: z.array(bestOfNApproachSchema).min(2).max(8).readonly(),
    base: z.string().min(1).max(200).optional(),
    mode: z.enum(['ask', 'acceptEdits', 'plan', 'auto', 'bypass']),
  })
  .readonly();

export const addBestOfNAttemptRequestSchema = z.object({ approach: bestOfNApproachSchema }).readonly();

export const pickBestOfNAttemptRequestSchema = z.object({ attemptId: id.nullable() }).readonly();

// @gen:schemas

export const bestOfNHttp = {
  listBestOfNRuns: bestOfNRunListSchema,
  getBestOfNRun: bestOfNRunCardSchema,
  openBestOfNRun: bestOfNRunCardSchema,
  addBestOfNAttempt: bestOfNRunCardSchema,
  verifyBestOfNAttempt: bestOfNRunCardSchema,
  pickBestOfNAttempt: bestOfNRunCardSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof bestOfNApi>;
