/**
 * Workflows over HTTP: the zod schemas HttpBackend validates answers with, and the server bodies (A4g.1–A4g.3; the
 * library, chains and placement, harnesses and kits: A4g.11, A4g.12, A4g.4, A4g.5).
 */
import * as z from 'zod';
import type { workflowsApi } from '../../contract/index.ts';
import { id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const TIERS = ['fast', 'standard', 'strong', 'frontier'] as const;
const SCOPES = ['org', 'hub'] as const;

/** A workflow's name: what a script is saved under in its project (letters, digits, - and _). */
export const WORKFLOW_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/** A script is at most 256 KiB (the runner's own limit for one pass). */
export const MAX_WORKFLOW_SOURCE = 256 * 1024;

const STEP_ID = /^[A-Za-z0-9_.-]{1,80}$/;
const OUTPUT = /^[A-Za-z0-9_-]{1,64}$/;
const MACHINE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const POLICY_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const MODES = ['plan', 'ask', 'acceptEdits', 'auto', 'bypass'] as const;
const FLAG_CODES = [
  'no-description',
  'unknown-step',
  'not-a-fan-out',
  'unknown-wait',
  'undescribed-step',
  'dynamic-steps',
] as const;
const note = z.string().max(500);

export const codeWorkflowHowSchema = z
  .object({
    summary: z.string().max(4000),
    steps: z
      .array(z.object({ id: z.string().min(1).max(80), says: z.string().max(1000) }).readonly())
      .max(200)
      .readonly(),
    fansOut: z.array(z.string().min(1).max(80)).max(50).readonly(),
    waitsOn: z.array(z.string().min(1).max(160)).max(50).readonly(),
    changes: z.string().max(2000),
    machines: z.string().max(1000),
  })
  .readonly();

const flagSchema = z
  .object({ code: z.enum(FLAG_CODES), id: z.string().max(160).nullable(), detail: z.string().max(500) })
  .readonly();

export const codeWorkflowChainSchema = z
  .object({
    calls: z.array(z.string().regex(WORKFLOW_NAME)).max(20).readonly(),
    outputs: z.array(z.string().regex(OUTPUT)).max(20).readonly(),
    waitsOn: z
      .array(z.object({ workflow: z.string().regex(WORKFLOW_NAME), output: z.string().regex(OUTPUT) }).readonly())
      .max(20)
      .readonly(),
  })
  .readonly();

const parentSchema = z
  .object({
    kind: z.enum(['library', 'workflow']),
    name: z.string().regex(WORKFLOW_NAME),
    version: z.number().int().min(1),
    sha: z.string().regex(/^[0-9a-f]{64}$/),
    libraryEntryId: id.nullable(),
    projectId: id.nullable(),
    workflowId: id.nullable(),
  })
  .readonly();

export const codeWorkflowKitSchema = z
  .object({
    version: z.number().int().min(1),
    sha: z.string().regex(/^[0-9a-f]{64}$/),
    status: z.enum(['proven', 'refused']),
    reason: z.string().max(2000).nullable(),
    files: z.array(z.string().max(300)).max(64).readonly(),
    subject: z.string().max(300),
    check: z.string().max(300),
    planted: z.number().int().min(0),
    caught: z.number().int().min(0),
    surviving: z.array(z.string().max(80)).max(100).readonly(),
    note,
    createdAt: timestamp,
  })
  .readonly();

export const codeWorkflowVersionSchema = z
  .object({
    version: z.number().int().min(1),
    sha: z.string().regex(/^[0-9a-f]{64}$/),
    bytes: z.number().int().min(0),
    note: z.string().max(500),
    createdBy: z.string().nullable(),
    createdAt: timestamp,
    how: codeWorkflowHowSchema.optional(),
    flags: z.array(flagSchema).max(400).readonly().optional(),
    chain: codeWorkflowChainSchema.optional(),
    placement: z.string().regex(POLICY_NAME).nullable().optional(),
  })
  .readonly();

const stepSchema = z
  .object({
    key: z.string().min(1).max(800),
    kind: z.enum(['agent', 'verify', 'ask', 'wait', 'call', 'output']),
    tier: z.enum(TIERS).nullable(),
    outcome: z.enum(['cached', 'ran', 'waiting', 'failed']),
    ms: z.number().int().min(0),
  })
  .readonly();

const loopSchema = z
  .object({
    loop: z.enum(['repeat-until', 'for-each', 'every', 'converge']),
    id: z.string().min(1).max(80),
    rounds: z.number().int().min(0),
    max: z.number().int().min(0),
    stopped: z.enum(['condition', 'max-rounds', 'converged', 'items-done']),
    stuck: z.boolean(),
  })
  .readonly();

export const codeWorkflowRunSchema = z
  .object({
    id,
    workflowId: id,
    version: z.number().int().min(1),
    status: z.enum(['done', 'failed', 'refused', 'waiting']),
    refusal: z
      .object({
        code: z.string().min(1).max(40),
        stepKey: z.string().max(800).nullable(),
        detail: z.string().max(2000),
      })
      .readonly()
      .nullable(),
    error: z.string().max(4000).nullable(),
    steps: z.array(stepSchema).max(5000).readonly(),
    loops: z.array(loopSchema).max(1000).readonly(),
    questions: z
      .array(
        z
          .object({
            stepKey: z.string().min(1).max(800),
            question: z.string().max(65_536),
            choices: z.array(z.string()).max(12).readonly(),
          })
          .readonly(),
      )
      .max(100)
      .readonly(),
    result: z.string().max(65_536).nullable(),
    startedAt: timestamp,
    finishedAt: timestamp,
    placements: z
      .array(
        z
          .object({ key: z.string().max(800), kind: z.enum(['pass', 'verify']), machine: z.string().max(80) })
          .readonly(),
      )
      .max(5000)
      .readonly()
      .optional(),
    descriptionFlags: z.array(flagSchema).max(200).readonly().optional(),
    started: z
      .array(
        z
          .object({
            workflowId: id,
            workflowName: z.string().regex(WORKFLOW_NAME),
            runId: id,
            output: z.string().regex(OUTPUT),
          })
          .readonly(),
      )
      .max(100)
      .readonly()
      .optional(),
    trigger: z
      .object({
        workflowId: id,
        workflowName: z.string().regex(WORKFLOW_NAME),
        output: z.string().regex(OUTPUT),
        outputId: id,
      })
      .readonly()
      .nullable()
      .optional(),
    kit: z
      .object({ version: z.number().int().min(1), sha: z.string().regex(/^[0-9a-f]{64}$/), reused: z.boolean() })
      .readonly()
      .nullable()
      .optional(),
    harness: z
      .object({ name: z.string().max(64), version: z.number().int().min(1) })
      .readonly()
      .nullable()
      .optional(),
    supervisor: z
      .object({ signal: z.string().max(40), attentionId: id.nullable() })
      .readonly()
      .nullable()
      .optional(),
  })
  .readonly();

export const codeWorkflowSchema = z
  .object({
    id,
    projectId: id,
    name: z.string().regex(WORKFLOW_NAME),
    description: z.string().max(500),
    latestVersion: z.number().int().min(1),
    versions: z.array(codeWorkflowVersionSchema).min(1).max(500).readonly(),
    promotions: z
      .array(z.object({ scope: z.enum(SCOPES), version: z.number().int().min(1) }).readonly())
      .max(2)
      .readonly(),
    lastRun: codeWorkflowRunSchema.nullable(),
    updatedAt: timestamp,
    forkedFrom: parentSchema.nullable().optional(),
    kit: codeWorkflowKitSchema.nullable().optional(),
  })
  .readonly();

export const codeWorkflowListSchema = z
  .object({ workflows: z.array(codeWorkflowSchema).max(500).readonly(), canWork: z.boolean() })
  .readonly();

export const saveCodeWorkflowRequestSchema = z
  .object({
    name: z.string().regex(WORKFLOW_NAME),
    description: z.string().max(500),
    source: z.string().min(1).max(MAX_WORKFLOW_SOURCE),
    note: z.string().max(500),
    how: codeWorkflowHowSchema.optional(),
    chain: codeWorkflowChainSchema.optional(),
    placement: z.string().regex(POLICY_NAME).nullable().optional(),
  })
  .readonly();

export const codeWorkflowSourceSchema = z
  .object({ workflowId: id, version: z.number().int().min(1), source: z.string().max(MAX_WORKFLOW_SOURCE) })
  .readonly();

export const promoteCodeWorkflowRequestSchema = z
  .object({ scope: z.enum(SCOPES), version: z.number().int().min(1) })
  .readonly();

export const codeWorkflowLibraryEntrySchema = z
  .object({
    id,
    scope: z.enum(SCOPES),
    name: z.string().regex(WORKFLOW_NAME),
    description: z.string().max(500),
    version: z.number().int().min(1),
    sha: z.string().regex(/^[0-9a-f]{64}$/),
    fromProjectId: id.nullable(),
    promotedBy: z.string().nullable(),
    promotedAt: timestamp,
    how: codeWorkflowHowSchema.optional(),
  })
  .readonly();

export const codeWorkflowLibrarySchema = z
  .object({ entries: z.array(codeWorkflowLibraryEntrySchema).max(1000).readonly() })
  .readonly();

export const runCodeWorkflowRequestSchema = z
  .object({
    version: z.number().int().min(1).optional(),
    args: z.string().max(65_536).optional(),
    harness: z.string().regex(POLICY_NAME).optional(),
  })
  .readonly();

export const codeWorkflowLibraryQuerySchema = z
  .object({ q: z.string().max(200).optional(), projectId: id.optional() })
  .readonly();

export const codeWorkflowLibrarySearchSchema = z
  .object({
    entries: z.array(codeWorkflowLibraryEntrySchema).max(1000).readonly(),
    workflows: z
      .array(
        z
          .object({
            projectId: id,
            workflowId: id,
            name: z.string().regex(WORKFLOW_NAME),
            description: z.string().max(500),
            latestVersion: z.number().int().min(1),
            forkedFrom: parentSchema.nullable(),
          })
          .readonly(),
      )
      .max(500)
      .readonly(),
  })
  .readonly();

export const forkCodeWorkflowRequestSchema = z
  .object({
    from: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('library'), entryId: id }).readonly(),
      z
        .object({ kind: z.literal('workflow'), projectId: id, workflowId: id, version: z.number().int().min(1) })
        .readonly(),
    ]),
    name: z.string().regex(WORKFLOW_NAME),
    note,
  })
  .readonly();

export const codeWorkflowDiffSchema = z
  .object({
    workflowId: id,
    from: z
      .object({
        label: z.enum(['parent', 'version']),
        name: z.string().regex(WORKFLOW_NAME),
        version: z.number().int().min(1),
        sha: z.string().regex(/^[0-9a-f]{64}$/),
      })
      .readonly(),
    to: z.object({ version: z.number().int().min(1), sha: z.string().regex(/^[0-9a-f]{64}$/) }).readonly(),
    lines: z
      .array(z.object({ op: z.enum(['same', 'add', 'del']), text: z.string() }).readonly())
      .max(20_000)
      .readonly(),
    added: z.number().int().min(0),
    removed: z.number().int().min(0),
  })
  .readonly();

const kitFile = z.object({ path: z.string().min(1).max(300), content: z.string().max(256 * 1024) }).readonly();
export const saveCodeWorkflowKitRequestSchema = z
  .object({
    files: z.array(kitFile).min(1).max(64).readonly(),
    subject: z.string().min(1).max(300),
    check: z.string().min(1).max(300),
    planted: z
      .array(
        z
          .object({
            id: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/),
            find: z.string().min(1).max(2000),
            replace: z.string().max(2000),
          })
          .readonly(),
      )
      .max(32)
      .readonly(),
    note,
  })
  .readonly();

const placementRule = z
  .object({
    kind: z.enum(['pass', 'verify', 'any']),
    steps: z
      .array(z.string().regex(/^[A-Za-z0-9_.-]{1,80}\*?$/))
      .max(50)
      .readonly(),
    machine: z.string().regex(MACHINE),
  })
  .readonly();

export const codePlacementPolicySchema = z
  .object({
    name: z.string().regex(POLICY_NAME),
    version: z.number().int().min(1),
    rules: z.array(placementRule).max(64).readonly(),
    fallback: z.string().regex(MACHINE).nullable(),
    note,
    createdBy: z.string().nullable(),
    createdAt: timestamp,
    usedBy: z.array(z.string().regex(WORKFLOW_NAME)).max(500).readonly(),
  })
  .readonly();

export const codePlacementPolicyListSchema = z
  .object({ policies: z.array(codePlacementPolicySchema).max(500).readonly() })
  .readonly();

export const saveCodePlacementPolicyRequestSchema = z
  .object({
    name: z.string().regex(POLICY_NAME),
    rules: z.array(placementRule).max(64).readonly(),
    fallback: z.string().regex(MACHINE).nullable(),
    note,
  })
  .readonly();

const tierEnum = z.enum(TIERS);
const modeEnum = z.enum(MODES);
const budgetSchema = z
  .object({
    maxCostUsd: z.number().min(0).max(100_000).nullable(),
    maxWallMinutes: z.number().int().min(1).max(100_000).nullable(),
    maxAgentSteps: z.number().int().min(0).max(100_000).nullable(),
    maxFrontierSteps: z.number().int().min(0).max(100),
  })
  .readonly();

const harnessSpecObject = z.object({
  instructions: z.string().max(20_000),
  roles: z
    .array(z.object({ name: z.string().min(1).max(80), instructions: z.string().max(4000) }).readonly())
    .max(20)
    .readonly(),
  tools: z
    .object({
      allow: z.array(z.string().min(1).max(120)).max(200).readonly().nullable(),
      deny: z.array(z.string().min(1).max(120)).max(200).readonly(),
    })
    .readonly(),
  tiers: z.object({ allowed: z.array(tierEnum).min(1).max(4).readonly(), default: tierEnum }).readonly(),
  mode: z.object({ default: modeEnum, max: modeEnum }).readonly(),
  hooks: z.array(z.string().min(1).max(120)).max(50).readonly(),
  verifier: z
    .array(z.object({ id: z.string().regex(STEP_ID), command: z.string().min(1).max(2000) }).readonly())
    .max(20)
    .readonly(),
  loop: z
    .object({ maxRounds: z.number().int().min(1).max(100), convergence: z.enum(['two-quiet', 'score']) })
    .readonly(),
  budget: budgetSchema,
  done: z
    .object({
      definitionVersion: z.number().int().min(1).nullable(),
      criteria: z.array(z.string().min(1).max(500)).max(30).readonly(),
    })
    .readonly(),
});
export const codeHarnessSpecSchema = harnessSpecObject.readonly();

export const codeHarnessSchema = z
  .object({
    id,
    name: z.string().regex(POLICY_NAME),
    version: z.number().int().min(1),
    status: z.enum(['active', 'proposed', 'rejected', 'superseded']),
    spec: codeHarnessSpecSchema,
    note,
    proposedByAgent: z.boolean(),
    proposedSessionId: z.string().max(80).nullable(),
    createdBy: z.string().nullable(),
    createdAt: timestamp,
    decidedBy: z.string().nullable(),
    decidedAt: timestamp.nullable(),
    decisionNote: z.string().max(500).nullable(),
  })
  .readonly();

export const codeHarnessListSchema = z
  .object({ harnesses: z.array(codeHarnessSchema).max(2000).readonly(), canWork: z.boolean() })
  .readonly();

export const saveCodeHarnessRequestSchema = z
  .object({ name: z.string().regex(POLICY_NAME), spec: codeHarnessSpecSchema, note })
  .readonly();

export const proposeCodeHarnessRequestSchema = z
  .object({
    name: z.string().regex(POLICY_NAME),
    spec: codeHarnessSpecSchema,
    note,
    sessionId: z.string().max(80).nullable(),
  })
  .readonly();

export const decideCodeHarnessRequestSchema = z.object({ accept: z.boolean(), note }).readonly();

export const codeHarnessTaskRequestSchema = z
  .object({
    tools: z.array(z.string().min(1).max(120)).max(500).readonly(),
    mode: modeEnum.nullable(),
    tier: tierEnum.nullable(),
    maxCostUsd: z.number().min(0).max(100_000).nullable(),
    maxWallMinutes: z.number().int().min(1).max(100_000).nullable(),
  })
  .readonly();

export const codeHarnessTaskSetupSchema = z
  .object({
    harness: z.object({ name: z.string().regex(POLICY_NAME), version: z.number().int().min(1) }).readonly(),
    instructions: z.string().max(100_000),
    tools: z.array(z.string().max(120)).max(500).readonly(),
    withheld: z.array(z.string().max(120)).max(500).readonly(),
    mode: modeEnum,
    modeLowered: z.boolean(),
    tier: tierEnum,
    allowedTiers: z.array(tierEnum).max(4).readonly(),
    budget: budgetSchema,
    hooks: z.array(z.string().max(120)).max(50).readonly(),
    verifier: harnessSpecObject.shape.verifier,
    loop: harnessSpecObject.shape.loop,
    done: harnessSpecObject.shape.done,
  })
  .readonly();

export const answerCodeWorkflowRequestSchema = z
  .object({ stepKey: z.string().min(1).max(800), answer: z.string().min(1).max(10_000) })
  .readonly();

export const workflowsHttp = {
  listCodeWorkflows: codeWorkflowListSchema,
  saveCodeWorkflow: codeWorkflowSchema,
  getCodeWorkflowSource: codeWorkflowSourceSchema,
  promoteCodeWorkflow: codeWorkflowLibraryEntrySchema,
  runCodeWorkflow: codeWorkflowRunSchema,
  answerCodeWorkflow: codeWorkflowSchema,
  getCodeWorkflowLibrary: codeWorkflowLibrarySchema,
  searchCodeWorkflowLibrary: codeWorkflowLibrarySearchSchema,
  forkCodeWorkflow: codeWorkflowSchema,
  getCodeWorkflowDiff: codeWorkflowDiffSchema,
  saveCodeWorkflowKit: codeWorkflowKitSchema,
  listCodePlacementPolicies: codePlacementPolicyListSchema,
  saveCodePlacementPolicy: codePlacementPolicySchema,
  listCodeHarnesses: codeHarnessListSchema,
  saveCodeHarness: codeHarnessSchema,
  proposeCodeHarness: codeHarnessSchema,
  decideCodeHarness: codeHarnessSchema,
  getCodeHarnessTaskSetup: codeHarnessTaskSetupSchema,
} satisfies HttpRoutesFor<typeof workflowsApi>;
