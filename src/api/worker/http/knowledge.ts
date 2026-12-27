/** Plans and the project's knowledge over HTTP: the zod schemas HttpBackend validates answers with, and the server bodies. */
import * as z from 'zod';
import { PERMISSION_MODES } from '../../../../packages/tool-host/src/protocol/permissions.ts';
import type { knowledgeApi } from '../../contract/index.ts';
import { id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const STEP_STATUSES = ['pending', 'in_progress', 'done', 'skipped', 'blocked'] as const;
const PLAN_STATUSES = ['draft', 'critiqued', 'approved', 'needs_reapproval', 'done', 'closed'] as const;
const text = (max: number) => z.string().max(max);
const strings = (max: number, count: number) => z.array(text(max)).max(count).readonly();

const planFile = z.object({ path: z.string().min(1).max(500), isNew: z.boolean() }).readonly();
const planDocumentStep = z
  .object({
    id: z.string().min(1).max(40),
    title: z.string().min(1).max(300),
    files: z.array(planFile).max(100).readonly(),
    reuses: strings(2000, 50),
    // No limit and maybe empty, as the agent's (the plan's critic names an empty one).
    check: z.string(),
    laneId: z.string().min(1).nullable(),
  })
  .readonly();

/**
 * A plan's document. Never stricter than what `submit_plan` accepts (packages/agent-runtime/src/planning/schema.ts): an
 * answer refused here is a plan the person never sees and cannot approve (2026-12-23: a 1,167-character check).
 */
export const codePlanDocumentSchema = z
  .object({
    title: z.string().min(1).max(300),
    context: text(10_000),
    decisions: z
      .array(z.object({ text: text(2000), reason: text(2000) }).readonly())
      .max(50)
      .readonly(),
    steps: z.array(planDocumentStep).max(200).readonly(),
    risks: strings(2000, 50),
    assumptions: strings(2000, 50),
    knownUnknowns: strings(2000, 50),
  })
  .readonly();

export const codePlanSchema = z
  .object({
    id: z.string().min(1),
    sessionId: id,
    version: z.number().int().min(1),
    status: z.enum(PLAN_STATUSES),
    document: codePlanDocumentSchema,
    progress: z.record(z.string(), z.enum(STEP_STATUSES)).readonly(),
    problems: z
      .array(z.object({ kind: z.string(), stepId: z.string().nullable(), message: z.string() }).readonly())
      .readonly(),
    approvedStepIds: z.array(z.string()).readonly(),
    approvedBy: z.string().nullable(),
    comments: z
      .array(
        z.object({ id: z.string(), section: z.string(), text: z.string(), by: z.string(), at: timestamp }).readonly(),
      )
      .readonly(),
    deviations: z
      .array(
        z
          .object({
            at: timestamp,
            stepId: z.string().nullable(),
            reason: z.string(),
            beyondScope: z.boolean(),
            refused: z.boolean().exactOptional(),
          })
          .readonly(),
      )
      .readonly(),
    closure: z
      .object({ at: timestamp, by: z.string().nullable(), leftOpen: z.array(z.string()).readonly() })
      .readonly()
      .exactOptional(),
    path: z.string().min(1),
    markdown: z.string(),
    updatedAt: timestamp,
  })
  .readonly();

export const codeSessionPlanSchema = z
  .object({
    plan: codePlanSchema.nullable(),
    permissionMode: z.enum(PERMISSION_MODES).exactOptional(),
    planDocumentClosed: z.boolean().exactOptional(),
  })
  .readonly();

export const codePlanActionSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('approve'),
      steps: z.union([z.literal('all'), z.array(z.string().min(1).max(40)).min(1).max(200).readonly()]),
    })
    .readonly(),
  z
    .object({
      action: z.literal('comment'),
      section: z.string().min(1).max(40),
      text: z.string().trim().min(1).max(2000),
    })
    .readonly(),
  z.object({ action: z.literal('edit'), document: codePlanDocumentSchema }).readonly(),
  z.object({ action: z.literal('close') }).readonly(),
]);

const rule = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('forbid_pattern'), pathGlob: z.string(), pattern: z.string() }).readonly(),
  z.object({ kind: z.literal('require_pattern'), pathGlob: z.string(), pattern: z.string() }).readonly(),
  z.object({ kind: z.literal('forbid_path'), pathGlob: z.string() }).readonly(),
]);
const invariantFields = {
  title: z.string(),
  why: z.string(),
  rule,
  severity: z.enum(['error', 'warning']),
  origin: z.enum(['init', 'incident', 'manual']),
};
const trigger = z
  .object({ pathGlob: z.string().nullable(), pattern: z.string().nullable(), toolName: z.string().nullable() })
  .readonly();

export const codeKnowledgeSchema = z
  .object({
    invariants: z
      .array(z.object({ id: z.string(), ...invariantFields, status: z.enum(['proposed', 'accepted']) }).readonly())
      .readonly(),
    tripwires: z
      .array(
        z
          .object({
            id: z.string(),
            title: z.string(),
            trigger,
            status: z.enum(['proposed', 'accepted']),
            text: z.string().nullable(),
          })
          .readonly(),
      )
      .readonly(),
    staleModules: z
      .array(z.object({ module: z.string(), changed: z.number().int(), total: z.number().int() }).readonly())
      .readonly(),
    appliedAt: timestamp.nullable(),
  })
  .readonly();

export const decideCodeKnowledgeRequestSchema = z
  .object({
    kind: z.enum(['invariant', 'tripwire']),
    id: z.string().min(1).max(100),
    decision: z.enum(['accept', 'reject']),
  })
  .readonly();

const DEPTHS = ['quick', 'standard', 'deep'] as const;

export const proposeCodeInitRequestSchema = z
  .object({ depth: z.enum(DEPTHS), refresh: z.boolean().optional() })
  .readonly();

export const codeInitProposalSchema = z
  .object({
    proposalId: z.string().min(1),
    depth: z.enum(DEPTHS),
    items: z
      .array(
        z
          .object({
            id: z.string(),
            kind: z.enum([
              'instructions',
              'brief',
              'module_map',
              'glossary',
              'commands',
              'onboarding',
              'module_instructions',
              'invariant',
              'tripwire',
            ]),
            title: z.string(),
            path: z.string().nullable(),
            content: z.string().nullable(),
            action: z.enum(['create', 'update', 'conflict']),
            invariant: z.object(invariantFields).readonly().nullable(),
            tripwire: z.object({ trigger, text: z.string() }).readonly().nullable(),
          })
          .readonly(),
      )
      .readonly(),
    keptFiles: z.array(z.string()).readonly(),
    keptTargets: z.array(z.string()).readonly(),
    commands: z
      .array(
        z
          .object({
            purpose: z.enum(['build', 'test', 'lint', 'typecheck', 'dev']),
            command: z.string(),
            proven: z.boolean(),
            note: z.string().nullable(),
          })
          .readonly(),
      )
      .readonly(),
    explorers: z.array(z.object({ module: z.string(), task: z.string() }).readonly()).readonly(),
  })
  .readonly();

export const applyCodeInitRequestSchema = z
  .object({
    proposalId: z.string().min(1).max(100),
    decisions: z
      .array(
        z.union([
          z.object({ itemId: z.string().min(1).max(600), decision: z.enum(['accept', 'drop']) }).readonly(),
          z
            .object({
              itemId: z.string().min(1).max(600),
              decision: z.literal('edit'),
              content: z.string().max(200_000),
            })
            .readonly(),
        ]),
      )
      .max(500)
      .readonly(),
  })
  .readonly();

export const codeInitResultSchema = z
  .object({
    written: z.array(z.string()).readonly(),
    invariants: z.array(z.string()).readonly(),
    tripwires: z.array(z.string()).readonly(),
    skipped: z.array(z.object({ itemId: z.string(), reason: z.string() }).readonly()).readonly(),
  })
  .readonly();

export const knowledgeHttp = {
  getCodeSessionPlan: codeSessionPlanSchema,
  actOnCodeSessionPlan: codeSessionPlanSchema,
  getCodeKnowledge: codeKnowledgeSchema,
  decideCodeKnowledge: codeKnowledgeSchema,
  proposeCodeInit: codeInitProposalSchema,
  applyCodeInit: codeInitResultSchema,
} satisfies HttpRoutesFor<typeof knowledgeApi>;
