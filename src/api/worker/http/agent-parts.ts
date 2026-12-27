/** Agent parts over HTTP: the schemas of the coding MessagePart kinds (contract: src/api/contract/agent-parts.ts). */
import * as z from 'zod';
import type {
  CommandStatus,
  FileEditAction,
  FileEditStatus,
  HunkDecision,
  KnownUnknownKind,
  ModelTier,
  PermissionAction,
  PermissionRequestStatus,
  PlanStepStatus,
  PlanTodoStatus,
  QuestionStatus,
  ReviewHunkPart,
  ReviewVerdictStatus,
  SubagentEscalation,
  SubagentRoleName,
  SubagentStatus,
  TaskVerification,
  TaskVerifiedBy,
  TestRunStatus,
} from '../../contract/index.ts';
import { PEER_MESSAGE_DELIVERIES, STEER_STATUSES } from '../../contract/index.ts';
import { PERMISSION_DECISIONS, PERMISSION_MODES } from '../../../../packages/tool-host/src/protocol/permissions.ts';
import { count, id, timestamp } from '../schemas.ts';
import { questionBatchPartSchema } from './attention.ts';
import { handBackPartSchema } from './hand-backs.ts';
import { hubApprovalPartSchema, hubPublishPartSchema } from './hub-cards.ts';

const ENUMS = {
  tier: ['fast', 'standard', 'strong', 'frontier'] as const satisfies readonly ModelTier[],
  frontierEntry: ['person', 'strong-failed-twice', 'large-plan'] as const satisfies readonly NonNullable<
    SubagentEscalation['frontierEntry']
  >[],
  todo: ['pending', 'in_progress', 'completed'] as const satisfies readonly PlanTodoStatus[],
  hunk: ['pending', 'accepted', 'rejected'] as const satisfies readonly HunkDecision[],
  editAction: ['create', 'modify', 'delete'] as const satisfies readonly FileEditAction[],
  editStatus: ['pending', 'applied', 'rejected'] as const satisfies readonly FileEditStatus[],
  command: [
    'pending',
    'running',
    'succeeded',
    'failed',
    'cancelled',
    'timed_out',
    'denied',
  ] as const satisfies readonly CommandStatus[],
  permissionAction: ['edit', 'execute', 'vcs'] as const satisfies readonly PermissionAction[],
  permissionStatus: ['pending', 'allowed', 'denied', 'expired'] as const satisfies readonly PermissionRequestStatus[],
  testRun: ['passed', 'failed', 'error', 'cancelled', 'timed_out'] as const satisfies readonly TestRunStatus[],
  running: ['running'] as const,
  subagent: [
    'starting',
    'working',
    'waiting_on_you',
    'waiting_for_machine',
    'done',
    'failed',
    'stopped',
  ] as const satisfies readonly SubagentStatus[],
  role: [
    'explorer',
    'coder',
    'verifier',
    'researcher',
    'designer',
    'reviewer',
  ] as const satisfies readonly SubagentRoleName[],
  question: ['pending', 'answered', 'dismissed'] as const satisfies readonly QuestionStatus[],
  unknown: ['untested', 'assumption', 'open_question', 'skipped'] as const satisfies readonly KnownUnknownKind[],
  verification: ['verified', 'unverified'] as const satisfies readonly TaskVerification['state'][],
  verifiedBy: ['test', 'second_machine'] as const satisfies readonly TaskVerifiedBy[],
  planStep: ['pending', 'in_progress', 'done', 'skipped', 'blocked'] as const satisfies readonly PlanStepStatus[],
  review: ['pending', 'approved', 'changes_requested'] as const satisfies readonly ReviewVerdictStatus[],
  reviewBy: ['person', 'reviewer'] as const satisfies readonly ReviewHunkPart['by'][],
} as const;

const PART = {
  plan: 'plan',
  fileEdit: 'file_edit',
  command: 'command',
  permission: 'permission_request',
  testRun: 'test_run',
  checkpoint: 'checkpoint',
  subagentStarted: 'subagent_started',
  subagentResult: 'subagent_result',
  question: 'question',
  knownUnknowns: 'known_unknowns',
  planStep: 'plan_step',
  reviewHunk: 'review_hunk',
  choicePick: 'choice_pick',
  modelRoute: 'model_route',
  steer: 'steer',
  peerMessage: 'peer_message',
} as const;

export const permissionDecisionSchema = z.enum(PERMISSION_DECISIONS);

export const diffHunkSchema = z
  .object({
    oldStart: count,
    oldLines: count,
    newStart: count,
    newLines: count,
    lines: z.array(z.string()).readonly(),
  })
  .readonly();

export const testSummarySchema = z
  .object({ total: count, passed: count, failed: count, skipped: count, durationMs: count })
  .readonly();

export const testRunStatusSchema = z.enum(ENUMS.testRun);

export const planPartSchema = z
  .object({
    type: z.literal(PART.plan),
    id,
    todos: z.array(z.object({ id, content: z.string(), status: z.enum(ENUMS.todo) }).readonly()).readonly(),
  })
  .readonly();

export const fileEditHunkSchema = z
  .object({
    oldStart: count,
    oldLines: count,
    newStart: count,
    newLines: count,
    lines: z.array(z.string()).readonly(),
    index: count,
    decision: z.enum(ENUMS.hunk),
  })
  .readonly();

export const fileEditPartSchema = z
  .object({
    type: z.literal(PART.fileEdit),
    id,
    path: z.string().min(1),
    action: z.enum(ENUMS.editAction),
    baseHash: z.string().nullable(),
    hunks: z.array(fileEditHunkSchema).readonly(),
    status: z.enum(ENUMS.editStatus),
    summary: z.string(),
    resultHash: z.string().nullable(),
  })
  .readonly();

export const commandPartSchema = z
  .object({
    type: z.literal(PART.command),
    id,
    command: z.string(),
    cwd: z.string(),
    streamId: id,
    status: z.enum(ENUMS.command),
    exitCode: z.number().int().nullable(),
    output: z.string(),
    durationMs: count.nullable(),
  })
  .readonly();

export const permissionRequestPartSchema = z
  .object({
    type: z.literal(PART.permission),
    id,
    action: z.enum(ENUMS.permissionAction),
    tool: z.string().min(1),
    target: z.string(),
    cwd: z.string().nullable(),
    sessionRule: z.string(),
    options: z.array(permissionDecisionSchema).readonly(),
    status: z.enum(ENUMS.permissionStatus),
    decision: permissionDecisionSchema.nullable(),
    reason: z.string().exactOptional(),
    endedReason: z.string().exactOptional(),
    plan: z.string().exactOptional(),
  })
  .readonly();

export const testRunPartSchema = z
  .object({
    type: z.literal(PART.testRun),
    id,
    runId: id,
    command: z.string(),
    status: z.enum([...ENUMS.running, ...ENUMS.testRun]),
    summary: testSummarySchema,
    failures: z
      .array(
        z
          .object({
            fullName: z.string(),
            message: z.string(),
            path: z.string().nullable(),
            line: z.number().int().positive().nullable(),
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();

export const checkpointPartSchema = z
  .object({
    type: z.literal(PART.checkpoint),
    id,
    checkpointId: id,
    label: z.string(),
    files: z.array(z.string()).readonly(),
    createdAt: timestamp,
    restoredAt: timestamp.nullable(),
  })
  .readonly();

export const subagentSummarySchema = z
  .object({
    subagentId: id,
    role: z.enum(ENUMS.role),
    title: z.string(),
    mode: z.enum(PERMISSION_MODES),
    modelId: z.string().nullable(),
    modelReason: z.string().nullable(),
    status: z.enum(ENUMS.subagent),
  })
  .readonly();

/** Parent by request: a worker's escalation (`SubagentEscalation`). */
export const subagentEscalationSchema = z
  .object({
    fromSubagentId: id,
    fromModelId: z.string().nullable(),
    fromTier: z.enum(ENUMS.tier).nullable(),
    toModelId: z.string().nullable(),
    toTier: z.enum(ENUMS.tier),
    reason: z.string().min(1).max(500),
    frontierEntry: z.enum(ENUMS.frontierEntry).nullable(),
  })
  .readonly();

/** Parent by request: a worker's card fields (`SubagentWorker`). */
export const subagentWorkerSchema = z
  .object({
    namedModelId: z.string().nullable(),
    displayName: z.string().nullable(),
    asked: z.string().max(200).nullable(),
    rounds: z.number().int().min(1),
    escalation: subagentEscalationSchema.nullable(),
    tokens: z.object({ input: count, output: count }).readonly(),
  })
  .readonly();

/** Parent by request: the session's worker spend against the parent alone (`WorkerSpendSummary`). */
export const workerSpendSummarySchema = z
  .object({
    workers: z.number().int().min(1),
    workerCostUsd: z.number().nonnegative(),
    unpricedCalls: count,
    parentModelId: z.string().nullable(),
    parentAloneUsd: z.number().nonnegative().nullable(),
  })
  .readonly();

export const subagentStartedPartSchema = z
  .object({ type: z.literal(PART.subagentStarted), id, subagents: z.array(subagentSummarySchema).readonly() })
  .readonly();

export const subagentResultPartSchema = z
  .object({
    type: z.literal(PART.subagentResult),
    id,
    subagent: subagentSummarySchema,
    summary: z.string(),
    costUsd: z.number().nonnegative().nullable(),
    durationMs: count.nullable(),
  })
  .readonly();

export const questionPartSchema = z
  .object({
    type: z.literal(PART.question),
    id,
    question: z.string(),
    options: z
      .array(
        z.object({ id, label: z.string(), description: z.string().nullable(), recommended: z.boolean() }).readonly(),
      )
      .readonly(),
    multiple: z.boolean(),
    allowText: z.boolean(),
    askedBy: z.object({ subagentId: id, title: z.string() }).readonly().nullable(),
    status: z.enum(ENUMS.question),
    answer: z
      .object({ optionIds: z.array(id).readonly(), text: z.string().nullable() })
      .readonly()
      .nullable(),
    // The page's own view of questions asked together (the server never sends these; ./../../contract/agent-parts.ts).
    group: z
      .object({ index: z.number().int(), count: z.number().int(), unanswered: z.number().int() })
      .readonly()
      .exactOptional(),
    draft: z
      .object({ optionIds: z.array(id).readonly(), text: z.string().nullable() })
      .readonly()
      .exactOptional(),
  })
  .readonly();

export const knownUnknownsPartSchema = z
  .object({
    type: z.literal(PART.knownUnknowns),
    id,
    items: z
      .array(z.object({ id, kind: z.enum(ENUMS.unknown), text: z.string(), path: z.string().nullable() }).readonly())
      .readonly(),
    verification: z
      .object({
        state: z.enum(ENUMS.verification),
        by: z.enum(ENUMS.verifiedBy).nullable(),
        reason: z.string(),
      })
      .readonly()
      .exactOptional(),
  })
  .readonly();

export const planStepPartSchema = z
  .object({
    type: z.literal(PART.planStep),
    id,
    planId: id,
    stepId: id,
    title: z.string(),
    status: z.enum(ENUMS.planStep),
    files: z.array(z.string()).readonly(),
    laneId: id.nullable(),
  })
  .readonly();

export const reviewHunkPartSchema = z
  .object({
    type: z.literal(PART.reviewHunk),
    id,
    path: z.string().min(1),
    hunk: diffHunkSchema,
    by: z.enum(ENUMS.reviewBy),
    verdict: z.enum(ENUMS.review),
    comment: z.string().nullable(),
  })
  .readonly();

export const choicePickPartSchema = z
  .object({
    type: z.literal(PART.choicePick),
    id,
    choiceId: id,
    question: z.string().min(1),
    option: z
      .object({ id: z.string().min(1), title: z.string().min(1), description: z.string().nullable() })
      .readonly(),
    optionCount: count,
    pickedAt: timestamp,
  })
  .readonly();

export const modelRoutePartSchema = z
  .object({
    type: z.literal(PART.modelRoute),
    id,
    entryId: z.string().min(1),
    position: z.number().int().positive(),
    entries: z.number().int().positive(),
    modelId: z.string().min(1),
    effort: z.enum(['none', 'low', 'medium', 'high', 'xhigh', 'max']),
    source: z.enum(['router', 'escalation', 'rule']),
    reason: z.string(),
  })
  .readonly();

export const steerPartSchema = z
  .object({
    type: z.literal(PART.steer),
    id,
    text: z.string(),
    status: z.enum(STEER_STATUSES),
    sentAt: timestamp,
    afterStep: count.nullable(),
    nextReplyId: id.nullable(),
  })
  .readonly();

export const peerMessagePartSchema = z
  .object({
    type: z.literal(PART.peerMessage),
    id,
    fromName: z.string().min(1).max(200),
    fromSessionId: id,
    fromTitle: z.string().max(500),
    fromProjectId: id.nullable(),
    fromProjectName: z.string().max(500).nullable(),
    text: z.string().max(4000),
    sentAt: timestamp,
    delivery: z.enum(PEER_MESSAGE_DELIVERIES),
  })
  .readonly();

/** The members MessagePart's discriminated union adds (./chat.ts). */
export const AGENT_PART_SCHEMAS = [
  planPartSchema,
  fileEditPartSchema,
  commandPartSchema,
  permissionRequestPartSchema,
  testRunPartSchema,
  checkpointPartSchema,
  subagentStartedPartSchema,
  subagentResultPartSchema,
  questionPartSchema,
  knownUnknownsPartSchema,
  planStepPartSchema,
  reviewHunkPartSchema,
  questionBatchPartSchema,
  handBackPartSchema,
  choicePickPartSchema,
  modelRoutePartSchema,
  hubApprovalPartSchema,
  hubPublishPartSchema,
  steerPartSchema,
  peerMessagePartSchema,
] as const;

/** A `tool.request` event's call (tool-host protocol v1; the host that runs it validates `tool` and `input`). */
export const codeToolCallSchema = z
  .object({
    id,
    tool: z.string().min(1).max(100),
    input: z.record(z.string(), z.unknown()).readonly(),
    protocol: z.string().regex(/^\d+\.\d+$/),
  })
  .readonly();
