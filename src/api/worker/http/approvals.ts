/**
 * Approvals over HTTP: the zod schemas HttpBackend validates the answers with (each infers its contract type), and
 * the request schemas the reference server parses bodies and queries with (server/features/approvals).
 */
import * as z from 'zod';
import type {
  ApprovalAssignee,
  ApprovalConfirm,
  ApprovalDecider,
  ApprovalEffect,
  ApprovalFieldType,
  ApprovalListState,
  ApprovalMode,
  ApprovalRequester,
  ApprovalExecution,
  TrustOutcome,
  TrustSubject,
  approvalsApi,
} from '../../contract/index.ts';
import { APPROVAL_SCOPES, APPROVAL_STATUSES, TRUST_LEVELS, TRUST_REASONS } from '../../contract/index.ts';
import { count, cursorPageSchema, exactPartial, id, nullSchema, pageQueryShape, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';
import { handBackPartSchema } from './hand-backs.ts';

const ENUMS = {
  status: APPROVAL_STATUSES,
  mode: ['live', 'dry_run'] as const satisfies readonly ApprovalMode[],
  effect: ['approve', 'reject'] as const satisfies readonly ApprovalEffect[],
  scope: APPROVAL_SCOPES,
  confirm: ['typed', 'hold'] as const satisfies readonly ApprovalConfirm[],
  fieldType: ['string', 'number', 'integer', 'boolean', 'array'] as const satisfies readonly ApprovalFieldType[],
  requesterKind: [
    'agent',
    'model',
    'assistant',
    'automation',
    'plugin',
    'mail',
    'code',
    'user',
    'system',
  ] as const satisfies readonly ApprovalRequester['kind'][],
  assigneeKind: ['user', 'role'] as const satisfies readonly ApprovalAssignee['kind'][],
  deciderKind: ['user', 'policy', 'grant', 'expiry'] as const satisfies readonly ApprovalDecider['kind'][],
  executionStatus: ['running', 'done', 'failed'] as const satisfies readonly ApprovalExecution['status'][],
  level: TRUST_LEVELS,
  reason: TRUST_REASONS,
  outcome: ['execute', 'ask', 'dry_run'] as const satisfies readonly TrustOutcome[],
  subjectKind: [
    'default',
    'model',
    'agent',
    'assistant',
    'automation',
    'tool',
    'plugin',
  ] as const satisfies readonly TrustSubject['kind'][],
  policyScope: ['org', 'user'] as const,
  listState: ['pending', 'decided', 'all'] as const satisfies readonly ApprovalListState[],
} as const;

/** Short free text (a title, a name, a tool id). */
const label = z.string().min(1).max(500);
/** A JSON object (arguments, a preview's data, meta). */
const data = z.record(z.string(), z.unknown()).readonly();
/** A sha256 hex digest. */
const hash = z.string().regex(/^[0-9a-f]{64}$/u);

export const approvalActionDefSchema = z
  .object({
    id: z.string().min(1).max(64),
    effect: z.enum(ENUMS.effect),
    ...exactPartial({
      label: label,
      scopes: z.array(z.enum(ENUMS.scope)).readonly(),
      requireComment: z.boolean(),
      confirm: z.enum(ENUMS.confirm),
      confirmPhrase: label,
    }),
  })
  .readonly();

export const approvalPreviewSchema = z.object({ kind: z.string().min(1).max(64), data: z.unknown() }).readonly();

export const approvalFieldSchemaSchema = z
  .object({
    type: z.enum(ENUMS.fieldType),
    ...exactPartial({
      title: z.string(),
      description: z.string(),
      format: z.string(),
      enum: z.array(z.union([z.string(), z.number()])).readonly(),
      minimum: z.number(),
      maximum: z.number(),
      maxLength: count,
      items: z.object({ type: z.enum(['string', 'number']) }).readonly(),
      widget: z.string(),
      readOnly: z.boolean(),
    }),
  })
  .readonly();

export const approvalFieldsSchemaSchema = z
  .object({
    type: z.literal('object'),
    properties: z.record(z.string(), approvalFieldSchemaSchema).readonly(),
    required: z.array(z.string()).readonly().exactOptional(),
  })
  .readonly();

export const approvalRequesterSchema = z
  .object({
    kind: z.enum(ENUMS.requesterKind),
    id: label,
    name: label,
    ...exactPartial({ model: label, ownerId: id }),
  })
  .readonly();

export const approvalRunSchema = z.object({ id, title: label }).readonly();

export const approvalAssigneeSchema = z.object({ kind: z.enum(ENUMS.assigneeKind), id, name: z.string() }).readonly();

export const approvalDecisionSchema = z
  .object({
    actionId: z.string().min(1),
    effect: z.enum(ENUMS.effect),
    scope: z.enum(ENUMS.scope),
    editedArgs: data.nullable(),
    comment: z.string().nullable(),
    payload: data.nullable(),
    decidedBy: z.object({ kind: z.enum(ENUMS.deciderKind), id: id.nullable(), name: z.string().nullable() }).readonly(),
    decidedAt: timestamp,
    approvedArgsHash: hash.nullable(),
  })
  .readonly();

export const approvalExecutionSchema = z
  .object({
    status: z.enum(ENUMS.executionStatus),
    startedAt: timestamp,
    finishedAt: timestamp.nullable(),
    result: z.string().nullable(),
    error: z.string().nullable(),
  })
  .readonly();

export const approvalPolicyNoteSchema = z
  .object({ level: z.enum(ENUMS.level), policyId: id.nullable(), reason: z.enum(ENUMS.reason) })
  .readonly();

export const approvalRequestSchema = z
  .object({
    id,
    v: z.number().int().positive(),
    tool: label,
    title: label,
    reason: z.string().nullable(),
    args: data,
    argsHash: hash,
    preview: approvalPreviewSchema,
    risk: z.string().min(1).max(32),
    source: z.string().min(1).max(64),
    requester: approvalRequesterSchema,
    run: approvalRunSchema.nullable(),
    conversationId: id.nullable(),
    messageId: id.nullable(),
    actions: z.array(approvalActionDefSchema).readonly(),
    fields: approvalFieldsSchemaSchema.nullable(),
    meta: data,
    mode: z.enum(ENUMS.mode),
    status: z.enum(ENUMS.status),
    assignee: approvalAssigneeSchema.nullable(),
    createdAt: timestamp,
    expiresAt: timestamp.nullable(),
    expiryAction: z.enum(ENUMS.effect),
    escalatedAt: timestamp.nullable(),
    decision: approvalDecisionSchema.nullable(),
    execution: approvalExecutionSchema.nullable(),
    policy: approvalPolicyNoteSchema.nullable(),
  })
  .readonly();

export const approvalPageSchema = cursorPageSchema(approvalRequestSchema);

/** The center's filters, as they arrive in a URL. */
export const listApprovalsQuerySchema = z
  .object({
    ...pageQueryShape,
    ...exactPartial({
      state: z.enum(ENUMS.listState),
      source: z.string().min(1),
      risk: z.string().min(1),
      tool: z.string().min(1),
      requester: z.string().min(1),
      runId: id,
      assignee: z.enum(['me', 'anyone']),
      since: timestamp,
    }),
  })
  .readonly();

export const approvalCountsSchema = z.object({ pending: count, assignedToMe: count, highRisk: count }).readonly();

const spendSchema = z.object({ amountMicros: count, currency: z.string().length(3) }).readonly();

export const createApprovalRequestSchema = z
  .object({
    tool: label,
    title: label,
    args: data,
    preview: approvalPreviewSchema,
    risk: z.string().min(1).max(32),
    source: z.string().min(1).max(64),
    requester: approvalRequesterSchema,
    ...exactPartial({
      reason: z.string().max(4_000),
      run: approvalRunSchema,
      conversationId: id,
      messageId: id,
      actions: z.array(approvalActionDefSchema).min(1).max(8).readonly(),
      fields: approvalFieldsSchemaSchema,
      meta: data,
      mode: z.enum(ENUMS.mode),
      assignee: approvalAssigneeSchema,
      expiresInMinutes: z
        .number()
        .int()
        .positive()
        .max(60 * 24 * 30),
      expiryAction: z.enum(ENUMS.effect),
      spend: spendSchema,
    }),
  })
  .readonly();

export const approvalCreatedSchema = z
  .object({ approval: approvalRequestSchema, executionToken: z.string().min(16) })
  .readonly();

export const respondToApprovalRequestSchema = z
  .object({
    actionId: z.string().min(1).max(64),
    argsHash: hash,
    ...exactPartial({
      scope: z.enum(ENUMS.scope),
      editedArgs: data,
      comment: z.string().max(4_000),
      payload: data,
    }),
  })
  .readonly();

export const respondToApprovalsRequestSchema = z
  .object({
    items: z
      .array(z.object({ id, argsHash: hash }).readonly())
      .min(1)
      .max(100)
      .readonly(),
    effect: z.enum(ENUMS.effect),
    comment: z.string().max(4_000).exactOptional(),
  })
  .readonly();

export const approvalBatchResultSchema = z
  .object({
    results: z
      .array(
        z
          .object({
            id,
            approval: approvalRequestSchema.nullable(),
            error: z.object({ code: z.string(), message: z.string() }).readonly().nullable(),
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();

export const reassignApprovalRequestSchema = z.object({ assignee: approvalAssigneeSchema }).readonly();

export const claimApprovalExecutionRequestSchema = z
  .object({ executionToken: z.string().min(16).max(256), argsHash: hash })
  .readonly();

export const approvalExecutionClaimSchema = z.object({ approval: approvalRequestSchema, args: data }).readonly();

export const completeApprovalExecutionRequestSchema = z
  .object({
    executionToken: z.string().min(16).max(256),
    status: z.enum(['done', 'failed']),
    ...exactPartial({ result: z.string().max(20_000), error: z.string().max(4_000) }),
  })
  .readonly();

export const trustSubjectSchema = z
  .object({ kind: z.enum(ENUMS.subjectKind), id: z.string().min(1).nullable(), name: z.string().nullable() })
  .readonly();

export const trustToolOverrideSchema = z.object({ tool: label, level: z.enum(ENUMS.level) }).readonly();
export const trustSpendCapSchema = spendSchema;
export const trustRateCapSchema = z
  .object({
    count: z.number().int().positive(),
    perMinutes: z
      .number()
      .int()
      .positive()
      .max(60 * 24),
  })
  .readonly();
const clock = z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/u);
export const trustQuietHoursSchema = z
  .object({ start: clock, end: clock, timeZone: z.string().min(1).max(64) })
  .readonly();

export const trustPolicySchema = z
  .object({
    id,
    scope: z.enum(ENUMS.policyScope),
    subject: trustSubjectSchema,
    level: z.enum(ENUMS.level),
    toolOverrides: z.array(trustToolOverrideSchema).readonly(),
    spendCap: trustSpendCapSchema.nullable(),
    rateCap: trustRateCapSchema.nullable(),
    quietHours: trustQuietHoursSchema.nullable(),
    updatedAt: timestamp,
  })
  .readonly();

export const trustPolicyListSchema = z
  .object({ policies: z.array(trustPolicySchema).readonly(), canEditOrg: z.boolean() })
  .readonly();

const policyOptions = {
  toolOverrides: z.array(trustToolOverrideSchema).max(50).readonly(),
  spendCap: trustSpendCapSchema.nullable(),
  rateCap: trustRateCapSchema.nullable(),
  quietHours: trustQuietHoursSchema.nullable(),
};

export const createTrustPolicyRequestSchema = z
  .object({
    scope: z.enum(ENUMS.policyScope),
    subject: trustSubjectSchema,
    level: z.enum(ENUMS.level),
    ...exactPartial(policyOptions),
  })
  .readonly();

export const updateTrustPolicyRequestSchema = z
  .object(exactPartial({ level: z.enum(ENUMS.level), ...policyOptions }))
  .readonly();

export const evaluateTrustPolicyRequestSchema = z
  .object({
    requester: approvalRequesterSchema,
    tool: label,
    risk: z.string().min(1).max(32),
    ...exactPartial({ spend: spendSchema, at: timestamp }),
  })
  .readonly();

export const trustEvaluationSchema = z
  .object({
    outcome: z.enum(ENUMS.outcome),
    level: z.enum(ENUMS.level),
    policyId: id.nullable(),
    reason: z.enum(ENUMS.reason),
  })
  .readonly();

const routingShape = {
  escalateAfterMinutes: z
    .number()
    .int()
    .positive()
    .max(60 * 24 * 7)
    .nullable(),
  escalateTo: approvalAssigneeSchema.nullable(),
  delegate: z.object({ to: approvalAssigneeSchema, until: timestamp }).readonly().nullable(),
  defaultExpiryMinutes: z
    .number()
    .int()
    .positive()
    .max(60 * 24 * 30),
  lowRiskOneTap: z.boolean(),
};

export const approvalRoutingSchema = z.object(routingShape).readonly();
export const updateApprovalRoutingRequestSchema = z.object(exactPartial(routingShape)).readonly();

export const approvalsHttp = {
  listApprovals: approvalPageSchema,
  getApprovalCounts: approvalCountsSchema,
  createApproval: approvalCreatedSchema,
  getApproval: approvalRequestSchema,
  respondToApproval: approvalRequestSchema,
  respondToApprovals: approvalBatchResultSchema,
  reassignApproval: approvalRequestSchema,
  cancelApproval: approvalRequestSchema,
  claimApprovalExecution: approvalExecutionClaimSchema,
  completeApprovalExecution: approvalRequestSchema,
  listTrustPolicies: trustPolicyListSchema,
  createTrustPolicy: trustPolicySchema,
  updateTrustPolicy: trustPolicySchema,
  deleteTrustPolicy: nullSchema,
  evaluateTrustPolicy: trustEvaluationSchema,
  getApprovalRouting: approvalRoutingSchema,
  updateApprovalRouting: approvalRoutingSchema,
  getHandBack: handBackPartSchema,
  runHandBack: handBackPartSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof approvalsApi>;
