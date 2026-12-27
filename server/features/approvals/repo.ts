/** The approvals module's tables (./migrations) and their row ⇄ contract mapping. */
import type { ColumnType, Kysely, Selectable } from 'kysely';
import type {
  ApprovalActionDef,
  ApprovalAssignee,
  ApprovalData,
  ApprovalDecision,
  ApprovalExecution,
  ApprovalFieldsSchema,
  ApprovalPolicyNote,
  ApprovalPreview,
  ApprovalRequest,
  ApprovalRequester,
  ApprovalRouting,
  ApprovalRun,
  ApprovalScope,
  TrustLevel,
  TrustPolicy,
  TrustQuietHours,
  TrustRateCap,
  TrustSpendCap,
  TrustSubject,
  TrustToolOverride,
} from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { IdentityTables } from '../../core/db/identity.ts';

/** A jsonb column: read as the value, written as its JSON text. */
type Json<T> = ColumnType<T, string, string>;
type JsonOrNull<T> = ColumnType<T | null, string | null, string | null>;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type ApprovalsTables = {
  approval_requests: {
    id: string;
    org_id: string;
    created_by: string;
    created_session: string | null;
    v: number;
    tool: string;
    title: string;
    reason: string | null;
    args: Json<ApprovalData>;
    args_hash: string;
    preview: Json<ApprovalPreview>;
    risk: string;
    source: string;
    requester: Json<ApprovalRequester>;
    requester_id: string;
    owner_id: string | null;
    run: JsonOrNull<ApprovalRun>;
    run_id: string | null;
    conversation_id: string | null;
    message_id: string | null;
    actions: Json<readonly ApprovalActionDef[]>;
    fields: JsonOrNull<ApprovalFieldsSchema>;
    meta: Json<ApprovalData>;
    mode: 'live' | 'dry_run';
    status: ApprovalRequest['status'];
    assignee: JsonOrNull<ApprovalAssignee>;
    assignee_kind: ApprovalAssignee['kind'] | null;
    assignee_id: string | null;
    created_at: Date;
    expires_at: Date | null;
    expiry_action: 'approve' | 'reject';
    escalate_at: Date | null;
    escalate_to: JsonOrNull<ApprovalAssignee>;
    escalated_at: Date | null;
    decision: JsonOrNull<ApprovalDecision>;
    execution: JsonOrNull<ApprovalExecution>;
    policy: JsonOrNull<ApprovalPolicyNote>;
    token_hash: string;
    claimed_at: Date | null;
  };
  approval_grants: {
    id: string;
    org_id: string;
    granted_by: string;
    requester_id: string;
    tool: string;
    scope: Exclude<ApprovalScope, 'once'>;
    within: string | null;
    created_at: Date;
  };
  trust_policies: {
    id: string;
    org_id: string;
    scope: 'org' | 'user';
    user_id: string | null;
    subject: Json<TrustSubject>;
    level: TrustLevel;
    tool_overrides: Json<readonly TrustToolOverride[]>;
    spend_cap: JsonOrNull<TrustSpendCap>;
    rate_cap: JsonOrNull<TrustRateCap>;
    quiet_hours: JsonOrNull<TrustQuietHours>;
    updated_at: Date;
  };
  approval_routing: {
    org_id: string;
    user_id: string;
    escalate_after_minutes: number | null;
    escalate_to: JsonOrNull<ApprovalAssignee>;
    delegate: JsonOrNull<ApprovalRouting['delegate']>;
    default_expiry_minutes: number;
    low_risk_one_tap: boolean;
    updated_at: Date;
  };
};

export type ApprovalsDb = Kysely<CoreTables & IdentityTables & ApprovalsTables>;

export const approvalsDb = (db: Kysely<CoreTables>): ApprovalsDb =>
  db.$extendTables<IdentityTables & ApprovalsTables>();

export type ApprovalRow = Selectable<ApprovalsTables['approval_requests']>;
export type PolicyRow = Selectable<ApprovalsTables['trust_policies']>;
export type RoutingRow = Selectable<ApprovalsTables['approval_routing']>;

/** JSON in, as the columns hold it. */
export const json = (value: unknown): string => JSON.stringify(value);
export const jsonOrNull = (value: unknown): string | null => (value === null ? null : JSON.stringify(value));

/** A row as the contract has it. */
export function toApproval(row: ApprovalRow): ApprovalRequest {
  return {
    id: row.id,
    v: row.v,
    tool: row.tool,
    title: row.title,
    reason: row.reason,
    args: row.args,
    argsHash: row.args_hash,
    preview: row.preview,
    risk: row.risk,
    source: row.source,
    requester: row.requester,
    run: row.run,
    conversationId: row.conversation_id,
    messageId: row.message_id,
    actions: row.actions,
    fields: row.fields,
    meta: row.meta,
    mode: row.mode,
    status: row.status,
    assignee: row.assignee,
    createdAt: row.created_at.toISOString(),
    expiresAt: row.expires_at?.toISOString() ?? null,
    expiryAction: row.expiry_action,
    escalatedAt: row.escalated_at?.toISOString() ?? null,
    decision: row.decision,
    execution: row.execution,
    policy: row.policy,
  };
}

export function toPolicy(row: PolicyRow): TrustPolicy {
  return {
    id: row.id,
    scope: row.scope,
    subject: row.subject,
    level: row.level,
    toolOverrides: row.tool_overrides,
    spendCap: row.spend_cap,
    rateCap: row.rate_cap,
    quietHours: row.quiet_hours,
    updatedAt: row.updated_at.toISOString(),
  };
}

/** The routing of a user who never set one. */
export const DEFAULT_ROUTING: ApprovalRouting = {
  escalateAfterMinutes: null,
  escalateTo: null,
  delegate: null,
  defaultExpiryMinutes: 24 * 60,
  lowRiskOneTap: false,
};

export function toRouting(row: RoutingRow | undefined): ApprovalRouting {
  if (row === undefined) return DEFAULT_ROUTING;
  return {
    escalateAfterMinutes: row.escalate_after_minutes,
    escalateTo: row.escalate_to,
    delegate: row.delegate,
    defaultExpiryMinutes: row.default_expiry_minutes,
    lowRiskOneTap: row.low_risk_one_tap,
  };
}
