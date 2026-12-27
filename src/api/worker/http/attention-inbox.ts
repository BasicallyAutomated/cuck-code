/** The attention inbox, question answers and the morning brief over HTTP (contract: src/api/contract/attention-inbox.ts). */
import * as z from 'zod';
import type { attentionInboxApi } from '../../contract/index.ts';
import { count, exactPartial, id, timestamp } from '../schemas.ts';
import { attentionItemSchema, questionBatchPartSchema } from './attention.ts';
import type { HttpRoutesFor } from './types.ts';

const KINDS = ['permission', 'question_batch', 'review', 'parked', 'supervisor', 'spend_tripwire', 'canary'] as const;

export const attentionInboxItemSchema = z
  .object({ ...attentionItemSchema.unwrap().shape, read: z.boolean() })
  .readonly();
export const attentionBadgeSchema = z.object({ unread: count, open: count }).readonly();
export const attentionInboxSchema = z
  .object({ items: z.array(attentionInboxItemSchema).readonly(), badge: attentionBadgeSchema })
  .readonly();

export const listAttentionQuerySchema = z
  .object({ ...exactPartial({ state: z.enum(['open', 'all']), kind: z.enum(KINDS) }) })
  .readonly();

export const markAttentionReadRequestSchema = z.union([
  z.object({ ids: z.array(id).min(1).max(200).readonly() }).readonly(),
  z.object({ all: z.literal(true) }).readonly(),
]);

export const answerAttentionQuestionRequestSchema = z
  .object({
    optionIds: z.array(id).max(6).readonly(),
    text: z.string().max(4000).nullable(),
  })
  .readonly()
  .refine((body) => body.optionIds.length > 0 || (body.text !== null && body.text.trim() !== ''));

export const briefEntrySchema = z
  .object({ title: z.string(), projectId: id, sessionId: id.nullable(), at: timestamp })
  .readonly();

export const briefCostSchema = z.object({ usd: z.number().min(0), calls: count, unpricedCalls: count }).readonly();

export const morningBriefSchema = z
  .object({
    id,
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    timeZone: z.string().min(1),
    generatedAt: timestamp,
    from: timestamp,
    to: timestamp,
    finished: z.array(briefEntrySchema).readonly(),
    failed: z.array(briefEntrySchema).readonly(),
    waiting: z.array(briefEntrySchema).readonly(),
    cost: briefCostSchema,
    quiet: z.boolean(),
  })
  .readonly();

export const briefPreferencesSchema = z
  .object({ enabled: z.boolean(), hour: z.number().int().min(0).max(23), timeZone: z.string().min(1).max(64) })
  .readonly();

export const briefViewSchema = z
  .object({ brief: morningBriefSchema.nullable(), preferences: briefPreferencesSchema })
  .readonly();

export const attentionInboxHttp = {
  getAttention: attentionInboxSchema,
  getAttentionBadge: attentionBadgeSchema,
  markAttentionRead: attentionBadgeSchema,
  dismissAttention: attentionBadgeSchema,
  getAttentionBatch: questionBatchPartSchema,
  answerAttentionQuestion: questionBatchPartSchema,
  getMorningBrief: briefViewSchema,
  updateBriefPreferences: briefPreferencesSchema,
} satisfies HttpRoutesFor<typeof attentionInboxApi>;
