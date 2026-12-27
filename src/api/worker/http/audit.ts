/** The audit log over HTTP (../../contract/audit.ts): the zod schemas HttpBackend validates answers with. */
import * as z from 'zod';
import {
  AUDIT_ACTIONS,
  type auditApi,
  type AuditChainStatus,
  type AuditExportFormat,
  type AuditTargetKind,
} from '../../contract/index.ts';
import { count, cursorPageSchema, exactPartial, id, pageQueryShape, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const TARGETS = [
  'member',
  'invite',
  'role',
  'org',
  'project',
  'task',
  'conversation',
  'moderationCase',
  'approval',
  'trustPolicy',
  'mcpConnection',
  'lanPage',
] as const satisfies readonly AuditTargetKind[];
const FORMATS = ['csv', 'json'] as const satisfies readonly AuditExportFormat[];
const CHAIN_STATUSES = ['intact', 'broken', 'unsupported'] as const satisfies readonly AuditChainStatus[];

export const auditEventSchema = z
  .object({
    id,
    at: timestamp,
    action: z.enum(AUDIT_ACTIONS),
    actorId: id,
    actorName: z.string(),
    targetKind: z.enum(TARGETS),
    targetId: id,
    targetLabel: z.string(),
    ipAddress: z.string().nullable(),
  })
  .readonly();

export const auditEventPageSchema = cursorPageSchema(auditEventSchema);

/** A local day (`YYYY-MM-DD`), as the audit filters take them. */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const auditFilterShape = exactPartial({
  action: z.enum(AUDIT_ACTIONS),
  actorId: id,
  from: day,
  to: day,
  q: z.string(),
});

/** `listAuditEvents`' query string as a server parses it (values arrive as text). */
export const listAuditEventsQuerySchema = z.object({ ...pageQueryShape, ...auditFilterShape }).readonly();

export const exportAuditEventsRequestSchema = z
  .object({
    format: z.enum(FORMATS),
    ...auditFilterShape,
  })
  .readonly();

export const auditExportSchema = z
  .object({ fileName: z.string().min(1), mimeType: z.string().min(1), content: z.string(), eventCount: count })
  .readonly();

export const verifyAuditLogResultSchema = z
  .object({
    status: z.enum(CHAIN_STATUSES),
    eventCount: count,
    checkedAt: timestamp,
    headHash: z.string().min(1).nullable(),
    firstBrokenEventId: id.nullable(),
  })
  .readonly();

// @gen:schemas

export const auditHttp = {
  listAuditEvents: auditEventPageSchema,
  exportAuditEvents: auditExportSchema,
  verifyAuditLog: verifyAuditLogResultSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof auditApi>;
