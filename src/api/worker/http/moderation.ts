/** Trust and safety over HTTP: the zod schemas HttpBackend validates the answers with (each infers its contract type). */
import * as z from 'zod';
import { CASE_SEVERITIES, REPORT_DETAILS_MAX, REPORT_TARGET_KINDS } from '../../../../config/moderation.ts';
import type {
  CaseStatus,
  moderationApi,
  ModerationActionKind,
  MuteTargetKind,
  ReportOutcome,
  ReportStatus,
} from '../../contract/index.ts';
import { count, cursorPageSchema, id, nullSchema, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const ENUMS = {
  reportStatus: ['received', 'reviewing', 'actioned', 'dismissed'] as const satisfies readonly ReportStatus[],
  reportOutcome: [
    'contentRemoved',
    'warned',
    'suspended',
    'banned',
    'noViolation',
  ] as const satisfies readonly ReportOutcome[],
  muteTarget: ['conversation', 'person'] as const satisfies readonly MuteTargetKind[],
  caseStatus: ['open', 'escalated', 'actioned', 'dismissed'] as const satisfies readonly CaseStatus[],
  action: [
    'dismiss',
    'removeContent',
    'warn',
    'suspend',
    'ban',
    'escalate',
  ] as const satisfies readonly ModerationActionKind[],
} as const;

/** A reason id (the registry's, config/moderation.ts; a backend may know more, shown as "Other"). */
const reason = z.string().min(1).max(64);

export const reportTargetSchema = z
  .object({ kind: z.enum(REPORT_TARGET_KINDS), id, conversationId: id.exactOptional() })
  .readonly();

export const reportSchema = z
  .object({
    id,
    target: reportTargetSchema,
    targetLabel: z.string(),
    reason,
    details: z.string(),
    status: z.enum(ENUMS.reportStatus),
    outcome: z.enum(ENUMS.reportOutcome).nullable(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .readonly();

export const createReportRequestSchema = z
  .object({
    target: reportTargetSchema,
    reason,
    details: z.string().max(REPORT_DETAILS_MAX),
    alsoBlock: z.boolean(),
  })
  .readonly();

export const blockedPersonSchema = z
  .object({ personId: id, displayName: z.string(), avatarUrl: z.string().nullable(), blockedAt: timestamp })
  .readonly();

export const blockedPeopleSchema = z.object({ blocks: z.array(blockedPersonSchema).readonly() }).readonly();

export const blockPersonRequestSchema = z.object({ personId: id }).readonly();

export const muteTargetSchema = z.object({ kind: z.enum(ENUMS.muteTarget), id }).readonly();

export const muteSchema = z
  .object({ id, target: muteTargetSchema, label: z.string(), createdAt: timestamp, until: timestamp.nullable() })
  .readonly();

export const mutesSchema = z.object({ mutes: z.array(muteSchema).readonly() }).readonly();

export const createMuteRequestSchema = z.object({ target: muteTargetSchema, until: timestamp.nullable() }).readonly();

export const casePersonSchema = z.object({ id, displayName: z.string(), avatarUrl: z.string().nullable() }).readonly();

export const moderationCaseSchema = z
  .object({
    id,
    target: reportTargetSchema,
    targetLabel: z.string(),
    subject: casePersonSchema.nullable(),
    reasons: z.array(z.object({ reason, count }).readonly()).readonly(),
    severity: z.enum(CASE_SEVERITIES),
    status: z.enum(ENUMS.caseStatus),
    reportCount: count,
    firstReportedAt: timestamp,
    lastReportedAt: timestamp,
    dueAt: timestamp,
    excerpt: z.string(),
  })
  .readonly();

const actionKind = z.enum(ENUMS.action);

export const moderationCaseDetailSchema = z
  .object({
    case: moderationCaseSchema,
    reports: z
      .array(z.object({ id, reporter: casePersonSchema, reason, details: z.string(), createdAt: timestamp }).readonly())
      .readonly(),
    context: z
      .array(
        z
          .object({ id, author: casePersonSchema, text: z.string(), createdAt: timestamp, reported: z.boolean() })
          .readonly(),
      )
      .readonly(),
    subjectHistory: z
      .array(z.object({ id, at: timestamp, caseId: id, reason, action: actionKind.nullable() }).readonly())
      .readonly(),
    reporters: z
      .array(z.object({ reporter: casePersonSchema, reportCount: count, upheldCount: count }).readonly())
      .readonly(),
    actions: z
      .array(
        z
          .object({
            id,
            action: actionKind,
            actorName: z.string(),
            at: timestamp,
            days: z.number().int().positive().nullable(),
            note: z.string(),
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();

export const actOnModerationCasesRequestSchema = z
  .object({
    caseIds: z.array(id).min(1).max(100).readonly(),
    action: actionKind,
    days: z.number().int().min(1).max(365).exactOptional(),
    note: z.string(),
  })
  .readonly();

export const moderationCasesSchema = z.object({ cases: z.array(moderationCaseSchema).readonly() }).readonly();

// @gen:schemas

export const moderationHttp = {
  createReport: reportSchema,
  listMyReports: cursorPageSchema(reportSchema),
  listBlockedPeople: blockedPeopleSchema,
  blockPerson: blockedPersonSchema,
  unblockPerson: nullSchema,
  listMutes: mutesSchema,
  createMute: muteSchema,
  deleteMute: nullSchema,
  listModerationCases: cursorPageSchema(moderationCaseSchema),
  getModerationCase: moderationCaseDetailSchema,
  actOnModerationCases: moderationCasesSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof moderationApi>;
