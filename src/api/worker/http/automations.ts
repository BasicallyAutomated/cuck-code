/** Automations over HTTP: the zod schemas HttpBackend validates answers with, and the server validates requests with. */
import * as z from 'zod';
import type { automationsApi } from '../../contract/index.ts';
import { count, id, nullSchema, timestamp } from '../schemas.ts';
import { queuedRunSchema } from './queue.ts';
import type { HttpRoutesFor } from './types.ts';

const url = z.string().min(1).max(2_000);

export const scheduleCadenceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('every'), minutes: z.number().int().min(5).max(10_080) }).readonly(),
  z.object({ kind: z.literal('daily'), atUtc: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }).readonly(),
]);

export const monitorCheckSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('url'), url, expectStatus: z.number().int().min(100).max(599).nullable() }).readonly(),
  z.object({ kind: z.literal('command'), command: z.string().min(1).max(2_000) }).readonly(),
  z
    .object({ kind: z.literal('log'), path: z.string().min(1).max(500), pattern: z.string().min(1).max(200) })
    .readonly(),
]);

export const triggerSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('schedule'), cadence: scheduleCadenceSchema }).readonly(),
  z.object({ kind: z.literal('webhook') }).readonly(),
  z
    .object({
      kind: z.literal('monitor'),
      check: monitorCheckSchema,
      everySeconds: z.number().int().min(30).max(86_400),
      debounce: z.number().int().min(1).max(20),
    })
    .readonly(),
]);

export const automationOutputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('report') }).readonly(),
  z.object({ kind: z.literal('notification') }).readonly(),
  z.object({ kind: z.literal('task'), title: z.string().min(1).max(200) }).readonly(),
  z.object({ kind: z.literal('review_branch') }).readonly(),
  z.object({ kind: z.literal('webhook'), url }).readonly(),
]);

export const triggerActionSchema = z
  .object({
    prompt: z.string().min(1).max(20_000).nullable(),
    mode: z.enum(['plan', 'ask', 'acceptEdits']),
    outputs: z.array(automationOutputSchema).max(8).readonly(),
  })
  .readonly();

export const codeTriggerSchema = z
  .object({
    id,
    projectId: id,
    name: z.string(),
    enabled: z.boolean(),
    source: triggerSourceSchema,
    action: triggerActionSchema,
    secretPreview: z.string(),
    healthy: z.boolean().nullable(),
    lastFiredAt: timestamp.nullable(),
    createdAt: timestamp,
  })
  .readonly();

export const codeAutomationOutputSchema = z
  .object({
    id,
    triggerId: id,
    kind: z.enum(['report', 'notification', 'task', 'review_branch']),
    title: z.string(),
    body: z.string(),
    ref: z.string().nullable(),
    createdAt: timestamp,
  })
  .readonly();

export const codeWebhookDeliverySchema = z
  .object({
    id,
    triggerId: id,
    host: z.string(),
    state: z.enum(['pending', 'delivered', 'failed']),
    attempts: count,
    lastStatus: z.number().int().nullable(),
    nextAttemptAt: timestamp.nullable(),
    createdAt: timestamp,
  })
  .readonly();

export const codeAutomationsSchema = z
  .object({
    triggers: z.array(codeTriggerSchema).readonly(),
    runs: z.array(queuedRunSchema).readonly(),
    outputs: z.array(codeAutomationOutputSchema).readonly(),
    deliveries: z.array(codeWebhookDeliverySchema).readonly(),
  })
  .readonly();

export const createCodeTriggerRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    source: triggerSourceSchema,
    action: triggerActionSchema,
    startIn: z.enum(['shadow', 'live']).optional(),
  })
  .readonly();

export const createdCodeTriggerSchema = z
  .object({ trigger: codeTriggerSchema, secret: z.string().min(1), hookUrl: z.string().nullable() })
  .readonly();

export const resumeQueuedRunRequestSchema = z
  .object({ maxCostUsd: z.number().positive().max(10_000).nullable().optional() })
  .readonly();

export const automationsHttp = {
  getCodeAutomations: codeAutomationsSchema,
  createCodeTrigger: createdCodeTriggerSchema,
  deleteCodeTrigger: nullSchema,
  resumeQueuedRun: queuedRunSchema,
} satisfies HttpRoutesFor<typeof automationsApi>;
