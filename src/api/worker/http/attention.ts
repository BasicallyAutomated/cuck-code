/** Batched questions and the attention item over HTTP (contract: src/api/contract/attention.ts; W3, lane cc27). */
import * as z from 'zod';
import type { AttentionKind, AttentionStatus, BatchQuestionStatus } from '../../contract/index.ts';
import { id, timestamp } from '../schemas.ts';

const QUESTION_STATUSES = ['open', 'answered', 'dismissed'] as const satisfies readonly BatchQuestionStatus[];
const ATTENTION_KINDS = [
  'permission',
  'question_batch',
  'review',
  'parked',
  'supervisor',
  'spend_tripwire',
  'canary',
] as const satisfies readonly AttentionKind[];
const ATTENTION_STATUSES = ['open', 'done', 'dismissed'] as const satisfies readonly AttentionStatus[];

export const batchQuestionSchema = z
  .object({
    id,
    question: z.string().min(1),
    assumption: z.string().min(1),
    options: z.array(z.object({ id, label: z.string(), recommended: z.boolean() }).readonly()).readonly(),
    blocking: z.boolean(),
    status: z.enum(QUESTION_STATUSES),
    answer: z
      .object({ optionIds: z.array(id).readonly(), text: z.string().nullable() })
      .readonly()
      .nullable(),
    overturned: z.object({ taskId: id, title: z.string() }).readonly().nullable(),
  })
  .readonly();

export const questionBatchPartSchema = z
  .object({
    type: z.literal('question_batch'),
    id,
    questions: z.array(batchQuestionSchema).min(1).readonly(),
    askedBy: z.object({ subagentId: id, title: z.string() }).readonly().nullable(),
    attentionId: id.nullable(),
  })
  .readonly();

export const attentionSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('session'), sessionId: id }).readonly(),
  z.object({ kind: z.literal('run'), runId: id }).readonly(),
  z.object({ kind: z.literal('automation'), automationRunId: id }).readonly(),
  z.object({ kind: z.literal('connection'), connectionId: id, label: z.string() }).readonly(),
]);

export const attentionItemSchema = z
  .object({
    id,
    kind: z.enum(ATTENTION_KINDS),
    projectId: id,
    source: attentionSourceSchema,
    title: z.string(),
    personId: id.nullable(),
    partId: id.nullable(),
    status: z.enum(ATTENTION_STATUSES),
    urgency: z.enum(['normal', 'high']),
    createdAt: timestamp,
    resolvedAt: timestamp.nullable(),
  })
  .readonly();
