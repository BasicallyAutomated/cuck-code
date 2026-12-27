/**
 * The diff reviewer's findings over HTTP (contract: src/api/contract/code-review.ts): the answers HttpBackend
 * validates and the request body the server checks.
 */
import * as z from 'zod';
import {
  CODE_REVIEW_DECISIONS,
  CODE_REVIEW_FATES,
  CODE_REVIEW_OUTCOMES,
  CODE_REVIEW_SEVERITIES,
  type codeReviewApi,
} from '../../contract/index.ts';
import { id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const codeReviewFindingSchema = z
  .object({
    id,
    runId: id,
    sessionId: id,
    path: z.string().min(1).max(1000),
    line: z.number().int().positive().nullable(),
    severity: z.enum(CODE_REVIEW_SEVERITIES),
    failure: z.string().min(1).max(2000),
    fate: z.enum(CODE_REVIEW_FATES),
    reason: z.string().max(2000).nullable(),
    modelId: z.string().max(200).nullable(),
    coderNote: z.string().max(2000).nullable(),
    decision: z.enum(CODE_REVIEW_DECISIONS).nullable(),
    decisionNote: z.string().max(2000).nullable(),
    decidedAt: timestamp.nullable(),
    createdAt: timestamp,
  })
  .readonly();

export const codeReviewPrecisionSchema = z
  .object({
    confirmed: z.number().int().nonnegative(),
    dismissed: z.number().int().nonnegative(),
    precision: z.number().min(0).max(1).nullable(),
    threshold: z.enum(CODE_REVIEW_SEVERITIES),
    floor: z.number().min(0).max(1),
    minDecided: z.number().int().nonnegative(),
    window: z.number().int().positive(),
  })
  .readonly();

export const codeReviewRunSchema = z
  .object({
    id,
    sessionId: id,
    outcome: z.enum(CODE_REVIEW_OUTCOMES),
    truncated: z.boolean(),
    diffChars: z.number().int().nonnegative(),
    findings: z.number().int().nonnegative(),
    createdAt: timestamp,
  })
  .readonly();

export const codeReviewFindingsSchema = z
  .object({
    projectId: id,
    precision: codeReviewPrecisionSchema,
    lastRun: codeReviewRunSchema.nullable(),
    findings: z.array(codeReviewFindingSchema).readonly(),
    canDecide: z.boolean(),
  })
  .readonly();

export const decideCodeReviewFindingRequestSchema = z
  .object({
    decision: z.enum(CODE_REVIEW_DECISIONS),
    note: z.string().trim().max(2000).nullable().exactOptional(),
  })
  .strict()
  .readonly();

export const codeReviewHttp = {
  listCodeReviewFindings: codeReviewFindingsSchema,
  decideCodeReviewFinding: codeReviewFindingsSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof codeReviewApi>;
