/** A reply's AI calls over HTTP (src/api/contract/message-calls.ts): the zod schema both routes answer with. */
import * as z from 'zod';
import type { LedgerHopTrigger, MessageCallOutcome, MessageCallRole } from '../../contract/index.ts';
import { count, timestamp } from '../schemas.ts';

const ROLES = [
  'router',
  'coder',
  'reviewer',
  'decision',
  'supervisor',
  'summary',
  'memory',
  'knowledge',
  'check',
  'engine',
  'other',
] as const satisfies readonly MessageCallRole[];
const OUTCOMES = ['ok', 'fellBack', 'failed', 'refused', 'parked'] as const satisfies readonly MessageCallOutcome[];
const TRIGGERS = [
  'error',
  'timeout',
  'rate-limit',
  'too-long',
  'circuit-open',
  'missing-capability',
  'account-unavailable',
  'blocked',
  'not-listed',
] as const satisfies readonly LedgerHopTrigger[];

export const messageCallHopSchema = z
  .object({
    modelId: z.string(),
    modelName: z.string(),
    trigger: z.enum(TRIGGERS).nullable(),
    detail: z.string().nullable(),
    at: timestamp,
  })
  .readonly();

export const messageCallSchema = z
  .object({
    id: z.string().min(1),
    at: timestamp,
    role: z.enum(ROLES),
    subagentId: z.string().nullable(),
    engine: z.string().nullable(),
    modelId: z.string().nullable(),
    modelName: z.string().nullable(),
    accountLabel: z.string().nullable(),
    outcome: z.enum(OUTCOMES),
    reason: z.string().nullable(),
    hops: z.array(messageCallHopSchema).readonly(),
    inputTokens: count,
    outputTokens: count,
    cacheReadTokens: count,
    cacheWriteTokens: count,
    costUsd: z.number().nullable(),
    costGap: z.string().nullable(),
    latencyMs: count.nullable(),
    attribution: z.enum(['exact', 'approximate']),
  })
  .readonly();

export const messageCallsSchema = z
  .object({
    messageId: z.string().min(1),
    calls: z.array(messageCallSchema).readonly(),
    generatedModelId: z.string().nullable(),
    generatedModelName: z.string().nullable(),
    askedModelId: z.string().nullable(),
    askedModelName: z.string().nullable(),
    mismatch: z.object({ reason: z.string().nullable() }).readonly().nullable(),
    approximate: z.boolean(),
    running: z.boolean(),
    costUsd: z.number().nullable(),
    unpricedCalls: count,
  })
  .readonly();
