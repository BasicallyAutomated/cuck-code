/** The check budget over HTTP (A2b.16): the zod schemas HttpBackend validates answers with, and the server's input. */
import * as z from 'zod';
import type { checkBudgetApi } from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const checkKindSchema = z.enum([
  'reviewer',
  'verifierDepth',
  'mutation',
  'ladderReview',
  'planCritic',
  'research',
  'supervisor',
]);
export const checkPresetSchema = z.enum(['full', 'balanced', 'conservative']);
export const checkSwitchSchema = z.enum(['on', 'off', 'auto']);
export const checkScopeSchema = z.enum(['project', 'session', 'workflow']);
const source = z.enum(['project', 'session', 'workflow', 'preset', 'default']);
const risk = z.enum(['low', 'medium', 'high']);

export const checkSwitchesSchema = z.partialRecord(checkKindSchema, checkSwitchSchema).readonly();

const level = z
  .object({
    scope: checkScopeSchema,
    scopeId: z.string(),
    preset: checkPresetSchema.nullable(),
    switches: checkSwitchesSchema,
    updatedAt: timestamp,
  })
  .readonly();

const spend = z
  .object({
    kind: checkKindSchema,
    calls: count,
    costUsd: z.number().nonnegative().nullable(),
    unpricedCalls: count,
    unpriced: z.array(z.string()).readonly(),
    costPerCallUsd: z.number().nonnegative().nullable(),
    measured: z.boolean(),
    runs: count,
    caught: count,
  })
  .readonly();

export const checkBudgetViewSchema = z
  .object({
    projectId: id,
    preset: checkPresetSchema,
    presetFrom: source,
    switches: z
      .array(z.object({ kind: checkKindSchema, value: checkSwitchSchema, from: source }).readonly())
      .readonly(),
    levels: z.object({ project: level.nullable(), session: level.nullable(), workflow: level.nullable() }).readonly(),
    spend: z.array(spend).readonly(),
    suggestions: z.array(z.object({ kind: checkKindSchema, runs: count }).readonly()).readonly(),
    windowDays: count,
    canChange: z.boolean(),
    generatedAt: timestamp,
  })
  .readonly();

const scopeId = z.string().min(1).max(200);

export const checkBudgetQuerySchema = z.object({ sessionId: scopeId.optional(), workflowId: scopeId.optional() });

export const setCheckBudgetLevelRequestSchema = z
  .object({
    scope: checkScopeSchema,
    scopeId: scopeId.optional(),
    preset: checkPresetSchema.nullable(),
    switches: checkSwitchesSchema,
  })
  .readonly();

export const decideCheckSuggestionRequestSchema = z.object({ decision: z.enum(['accept', 'dismiss']) }).readonly();

export const plannedCheckSchema = z
  .object({
    kind: checkKindSchema,
    run: z.boolean(),
    required: z.boolean(),
    cause: z.enum([
      'switch_on',
      'switch_off',
      'auto_risk',
      'auto_low_risk',
      'required_action',
      'required_proof',
      'nothing_to_test',
    ]),
    requiredBy: z.string().nullable(),
  })
  .readonly();

export const checkPlanViewSchema = z
  .object({
    sessionId: z.string(),
    subagentId: z.string().nullable(),
    taskId: z.string(),
    preset: checkPresetSchema,
    risk,
    reasons: z.array(z.object({ code: z.string(), detail: z.string(), level: risk }).readonly()).readonly(),
    checks: z.array(plannedCheckSchema).readonly(),
    summary: z.string(),
    createdAt: timestamp,
  })
  .readonly();

/** A subagent's planned checks on its crew card (`SubagentChecks`). */
export const subagentChecksSchema = z
  .object({ preset: checkPresetSchema, risk, checks: z.array(plannedCheckSchema).readonly(), summary: z.string() })
  .readonly();

export const checkPlanListSchema = z.object({ data: z.array(checkPlanViewSchema).readonly() }).readonly();

export const checkPlansQuerySchema = z.object({ sessionId: scopeId });

// @gen:schemas

export const checkBudgetHttp = {
  getCheckBudget: checkBudgetViewSchema,
  setCheckBudgetLevel: checkBudgetViewSchema,
  decideCheckSuggestion: checkBudgetViewSchema,
  listCheckPlans: checkPlanListSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof checkBudgetApi>;
