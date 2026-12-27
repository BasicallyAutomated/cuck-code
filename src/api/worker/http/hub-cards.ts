/** Hub cards over HTTP (contract: src/api/contract/hub-cards.ts; hub API 2.3): the two parts and the two presses. */
import * as z from 'zod';
import type { HubApprovalStatus, HubDecidedVia, HubPublishStatus } from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';

const APPROVAL_STATUSES = [
  'waiting',
  'deciding',
  'approved',
  'rejected',
  'expired',
  'superseded',
] as const satisfies readonly HubApprovalStatus[];
const PUBLISH_STATUSES = [
  'staged',
  'publishing',
  'published',
  'discarded',
  'expired',
  'failed',
] as const satisfies readonly HubPublishStatus[];
const DECIDED_VIA = ['app', 'hub', 'inbox', 'elicitation'] as const satisfies readonly HubDecidedVia[];

/** A hub's own id (an approval or a publish): bounded, path-safe characters only. */
const hubId = z.string().regex(/^[A-Za-z0-9_.:-]{1,120}$/u);
const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/u);
/** The transfer's SHA-256, base64url (what the hub echoes back). */
const zipSha256 = z.string().regex(/^[A-Za-z0-9_+/=-]{20,100}$/u);
const organization = z.object({ id: hubId, name: z.string().max(200) }).readonly();

export const hubApprovalPartSchema = z
  .object({
    type: z.literal('hub_approval'),
    id,
    sessionId: id,
    approvalId: hubId,
    hubName: z.string().max(200),
    organization,
    tool: z.string().max(100),
    area: z.string().max(80),
    title: z.string().max(300),
    previewText: z.string().max(4_000),
    previewHash: sha256Hex,
    approveUrl: z.string().max(600),
    status: z.enum(APPROVAL_STATUSES),
    ok: z.boolean().nullable(),
    resultText: z.string().max(2_000).nullable(),
    decidedVia: z.enum(DECIDED_VIA).nullable(),
    createdAt: timestamp,
    expiresAt: timestamp,
    decidedAt: timestamp.nullable(),
  })
  .readonly();

export const hubPublishPartSchema = z
  .object({
    type: z.literal('hub_publish'),
    id,
    sessionId: id,
    publishId: hubId,
    projectId: id,
    hubName: z.string().max(200),
    organization,
    title: z.string().max(120),
    files: count,
    unpackedBytes: count,
    zipBytes: count,
    zipSha256,
    replaces: z.object({ buildId: hubId, version: count }).readonly().nullable(),
    status: z.enum(PUBLISH_STATUSES),
    url: z.string().max(600).nullable(),
    version: count.nullable(),
    reason: z.string().max(600).nullable(),
    decidedVia: z.enum(['app', 'hub']).nullable(),
    createdAt: timestamp,
    expiresAt: timestamp,
    decidedAt: timestamp.nullable(),
  })
  .readonly();

export const hubCardSchema = z.discriminatedUnion('type', [hubApprovalPartSchema, hubPublishPartSchema]);

export const decideHubApprovalRequestSchema = z
  .object({ decision: z.enum(['approved', 'rejected']), previewHash: sha256Hex })
  .strict()
  .readonly();

export const decideHubPublishRequestSchema = z
  .object({ decision: z.enum(['publish', 'discard']), zipSha256 })
  .strict()
  .readonly();
