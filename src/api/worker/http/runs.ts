/** Multi-machine runs over HTTP: the zod schemas HttpBackend validates with, and the server's request schema. */
import * as z from 'zod';
import { PERMISSION_MODES } from '../../../../packages/tool-host/src/protocol/permissions.ts';
import { CODE_TOOL_EFFECTS, type ExternalEngineKind, type runsApi } from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const placement = z.enum(['hub-sandbox', 'worker-sandbox', 'worker-direct']);
const networkMode = z.enum(['none', 'isolated', 'run', 'lan']);

// The variants are plain objects (a discriminated union reads each one's `kind`); the union is read-only as a whole.
const readiness = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('none') }),
    z.object({ kind: z.literal('output'), pattern: z.string().min(1).max(200) }),
    z.object({ kind: z.literal('command'), command: z.string().min(1).max(1000) }),
  ])
  .readonly();

export const runRoleSpecSchema = z
  .object({
    name: z.string().regex(/^[a-z][a-z0-9-]{0,30}$/),
    machineId: id.nullable(),
    level: z.enum(['sandbox', 'direct']),
    workdir: z.string().min(1).max(1024).nullable(),
    command: z.string().min(1).max(4000),
    order: z.number().int().min(0).max(9),
    readiness,
    port: z.number().int().min(1024).max(65535).nullable(),
    until: z.enum(['exit', 'teardown']),
    artifacts: z.array(z.string().min(1).max(512)).max(20).readonly(),
  })
  .readonly();

export const startRunRequestSchema = z
  .object({
    name: z.string().min(1).max(100),
    roles: z.array(runRoleSpecSchema).min(1).max(16).readonly(),
    timeoutSeconds: z.number().int().min(5).max(3600),
    readinessSeconds: z.number().int().min(1).max(3600).exactOptional(),
    sessionId: id.nullable().exactOptional(),
    network: networkMode.exactOptional(),
  })
  .readonly();

const runRoleSchema = z
  .object({
    name: z.string(),
    order: count,
    placement,
    machineId: id.nullable(),
    machineName: z.string(),
    state: z.enum(['waiting', 'placing', 'starting', 'ready', 'exited', 'failed', 'stopped']),
    address: z.string().nullable(),
    startedAt: timestamp.nullable(),
    readyAt: timestamp.nullable(),
    endedAt: timestamp.nullable(),
    exitCode: z.number().int().nullable(),
    reason: z.string().nullable(),
    logTail: z.string(),
  })
  .readonly();

const runArtifactSchema = z
  .object({
    id: id,
    role: z.string(),
    path: z.string(),
    sizeBytes: count.nullable(),
    reason: z.string().nullable(),
  })
  .readonly();

export const runSchema = z
  .object({
    id,
    projectId: id,
    sessionId: id.nullable(),
    name: z.string(),
    state: z.enum(['starting', 'running', 'collecting', 'passed', 'failed', 'timed_out', 'stopped']),
    createdAt: timestamp,
    endedAt: timestamp.nullable(),
    timeoutSeconds: count,
    network: networkMode.exactOptional(),
    roles: z.array(runRoleSchema).readonly(),
    edges: z
      .array(
        z
          .object({
            consumer: z.string(),
            provider: z.string(),
            variable: z.string(),
            reachable: z.boolean(),
            via: z.enum(['loopback', 'run-network', 'relay', 'lan']).nullable().exactOptional(),
            why: z.string().nullable().exactOptional(),
          })
          .readonly(),
      )
      .readonly(),
    artifacts: z.array(runArtifactSchema).readonly(),
    events: z
      .array(
        z
          .object({
            at: timestamp,
            role: z.string().nullable(),
            kind: z.enum([
              'placed',
              'started',
              'ready',
              'exited',
              'failed',
              'timeout',
              'stopped',
              'collected',
              'teardown',
              'unreachable',
            ]),
            text: z.string(),
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();

export const runsListSchema = z.object({ runs: z.array(runSchema).readonly() }).readonly();

export const runArtifactContentSchema = z
  .object({ artifact: runArtifactSchema, content: z.string(), truncated: z.boolean() })
  .readonly();

const matrixBrowser = z.enum(['chromium', 'firefox', 'webkit']);
const matrixOs = z.enum(['linux', 'windows', 'macos']);
const matrixViewport = z
  .object({
    name: z.string().regex(/^[a-z][a-z0-9-]{0,30}$/),
    width: z.number().int().min(200).max(3840),
    height: z.number().int().min(200).max(2160),
  })
  .readonly();

export const startMatrixRequestSchema = z
  .object({
    name: z.string().min(1).max(100),
    page: z.object({ kind: z.literal('file'), path: z.string().min(1).max(512) }).readonly(),
    targets: z
      .array(z.object({ browser: matrixBrowser, os: matrixOs.nullable() }).readonly())
      .min(1)
      .max(12)
      .readonly(),
    viewports: z.array(matrixViewport).min(1).max(4).readonly(),
    tolerance: z.number().int().min(0).max(255).exactOptional(),
    thresholdShare: z.number().min(0).max(1).exactOptional(),
    retries: z.number().int().min(0).max(3).exactOptional(),
    settleMs: z.number().int().min(0).max(10_000).exactOptional(),
    workers: z
      .array(z.object({ machineId: id, folder: z.string().min(1).max(1024) }).readonly())
      .max(4)
      .readonly()
      .exactOptional(),
  })
  .readonly();

const matrixCellSchema = z
  .object({
    id: z.string(),
    browser: matrixBrowser,
    os: matrixOs.nullable(),
    viewport: matrixViewport,
    machineId: id.nullable(),
    machineName: z.string().nullable(),
    state: z.enum(['waiting', 'shooting', 'passed', 'new', 'changed', 'flaky', 'failed', 'unplaced', 'accepted']),
    attempts: z
      .array(
        z
          .object({
            at: timestamp,
            machineName: z.string(),
            outcome: z.enum(['shot', 'error', 'reshot']),
            note: z.string(),
          })
          .readonly(),
      )
      .readonly(),
    diffShare: z.number().min(0).max(1).nullable(),
    changedPixels: count.nullable(),
    baselineAt: timestamp.nullable(),
    reason: z.string().nullable(),
    images: z.object({ baseline: z.boolean(), current: z.boolean(), diff: z.boolean() }).readonly(),
  })
  .readonly();

export const matrixRunSchema = z
  .object({
    id,
    projectId: id,
    name: z.string(),
    page: z.object({ kind: z.literal('file'), path: z.string() }).readonly(),
    state: z.enum(['running', 'passed', 'changed', 'failed']),
    createdAt: timestamp,
    endedAt: timestamp.nullable(),
    tolerance: count,
    thresholdShare: z.number().min(0).max(1),
    retries: count,
    cells: z.array(matrixCellSchema).readonly(),
    retryRules: z.array(z.string()).readonly(),
  })
  .readonly();

export const matrixRunsListSchema = z.object({ matrices: z.array(matrixRunSchema).readonly() }).readonly();

export const matrixImageSchema = z
  .object({
    kind: z.enum(['baseline', 'current', 'diff']),
    width: count,
    height: count,
    pngBase64: z.string(),
  })
  .readonly();

/** Below: outside-engine runs and replays over HTTP (contract: src/api/contract/runs.ts; W3, lane cc27). */
const ENGINES = ['claude-code', 'opencode', 'codex'] as const satisfies readonly ExternalEngineKind[];

export const externalEngineRunSchema = z
  .object({
    sessionId: id,
    engine: z.enum(ENGINES),
    engineVersion: z.string().nullable(),
    engineSessionId: z.string().nullable(),
    state: z.enum(['starting', 'running', 'waiting_on_you', 'done', 'stopped', 'failed']),
    reportedCostUsd: z.number().nonnegative().nullable(),
    startedAt: timestamp,
    endedAt: timestamp.nullable(),
  })
  .readonly();

export const replayRequestSchema = z
  .object({
    sourceSessionId: id,
    untilTurnId: id.nullable(),
    untilStepIndex: count.nullable(),
    modelId: z.string().nullable(),
    prompt: z.string().nullable(),
    onUnmatched: z.enum(['stop', 'gap']),
  })
  .readonly()
  .refine((request) => (request.untilTurnId === null) === (request.untilStepIndex === null), {
    message: 'a fork point names both its turn and its step' as const,
    path: ['untilStepIndex' as const],
  });

export const replaySummarySchema = z
  .object({
    sessionId: id,
    sourceSessionId: id,
    matched: z.object({ exact: count, sameTool: count, unmatched: count }).readonly(),
    stoppedAt: z.object({ turnId: id, stepIndex: count }).readonly().nullable(),
  })
  .readonly();

/** Forks and replays of a code session (A5.13; server/features/forks). */
const matchedSchema = z.object({ exact: count, sameTool: count, unmatched: count }).readonly();

export const codeSessionStepSchema = z
  .object({
    turnId: id,
    turnNumber: z.number().int().positive(),
    stepIndex: count,
    tool: z.string(),
    effect: z.enum(CODE_TOOL_EFFECTS).nullable(),
  })
  .readonly();

export const codeLineageEntrySchema = z
  .object({
    sessionId: id,
    sourceSessionId: id,
    kind: z.enum(['fork', 'replay']),
    title: z.string(),
    fromTurnId: id.nullable(),
    fromStepIndex: count.nullable(),
    modelId: z.string().nullable(),
    matched: matchedSchema.nullable(),
    createdAt: timestamp,
  })
  .readonly();

export const codeSessionLineageSchema = z
  .object({
    sessionId: id,
    steps: z.array(codeSessionStepSchema).readonly(),
    parent: codeLineageEntrySchema.nullable(),
    children: z.array(codeLineageEntrySchema).readonly(),
    models: z.array(z.object({ id: z.string(), name: z.string() }).readonly()).readonly(),
  })
  .readonly();

export const forkCodeSessionRequestSchema = z
  .object({ turnId: id, stepIndex: count.nullable(), title: z.string().min(1).max(200).optional() })
  .readonly();

export const codeSessionForkSchema = z
  .object({
    sessionId: id,
    title: z.string(),
    mode: z.enum(PERMISSION_MODES),
    lowered: z.boolean(),
    turns: count,
    steps: count,
  })
  .readonly();

export const codeReplaySchema = z
  .object({
    sessionId: id,
    sourceSessionId: id,
    matched: matchedSchema,
    stoppedAt: z.object({ turnId: id, stepIndex: count }).readonly().nullable(),
    title: z.string(),
    modelId: z.string(),
    writesAnswered: count,
    steps: count,
  })
  .readonly();

export const runsHttp: HttpRoutesFor<typeof runsApi> = {
  listRuns: runsListSchema,
  startRun: runSchema,
  getRun: runSchema,
  stopRun: runSchema,
  getRunArtifact: runArtifactContentSchema,
  listMatrices: matrixRunsListSchema,
  startMatrix: matrixRunSchema,
  getMatrix: matrixRunSchema,
  getMatrixImage: matrixImageSchema,
  acceptMatrixCell: matrixRunSchema,
  getCodeSessionLineage: codeSessionLineageSchema,
  forkCodeSession: codeSessionForkSchema,
  replayCodeSession: codeReplaySchema,
};
