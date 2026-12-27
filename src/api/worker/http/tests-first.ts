/**
 * Tests-first mode over HTTP (contract: src/api/contract/tests-first.ts): the answers HttpBackend validates and the
 * request bodies the server checks.
 */
import * as z from 'zod';
import { CODE_TESTS_FIRST_PHASES, type testsFirstApi } from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

/** A note or a reason the person writes on the card (the agent reads it as feedback). */
const NOTE_MAX = 4000;

export const codeTestsFirstTestSchema = z
  .object({
    path: z.string().min(1).max(1000),
    total: count,
    passed: count,
    failed: count,
    crashed: z.boolean(),
    hash: z.string().nullable(),
    approvedHash: z.string().nullable(),
  })
  .readonly();

export const codeTestsFirstSchema = z
  .object({
    sessionId: id,
    on: z.boolean(),
    phase: z.enum(CODE_TESTS_FIRST_PHASES).nullable(),
    tests: z.array(codeTestsFirstTestSchema).readonly(),
    approvedAt: timestamp.nullable(),
    changed: z.array(z.string()).readonly(),
    feedback: z.string().nullable(),
    refusal: z.string().nullable(),
    canAnswer: z.boolean(),
    updatedAt: timestamp.nullable(),
  })
  .readonly();

export const setCodeTestsFirstRequestSchema = z.object({ on: z.boolean() }).readonly();

export const codeTestsFirstAnswerSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('approve') }).readonly(),
  z.object({ kind: z.literal('edit'), note: z.string().min(1).max(NOTE_MAX) }).readonly(),
  z.object({ kind: z.literal('reject'), reason: z.string().min(1).max(NOTE_MAX) }).readonly(),
]);

export const testsFirstHttp = {
  getCodeSessionTestsFirst: codeTestsFirstSchema,
  setCodeSessionTestsFirst: codeTestsFirstSchema,
  answerCodeSessionTestsFirst: codeTestsFirstSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof testsFirstApi>;
