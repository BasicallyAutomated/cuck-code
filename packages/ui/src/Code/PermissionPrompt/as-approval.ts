/** A coding agent's permission question read as an approval request (PermissionPrompt draws it on the approval card). */
import { t } from '../../adapters/strings.ts';
import type {
  ApprovalRequest,
  PermissionRequestPart,
  PermissionRequestStatus,
} from '../../contract/app-contract.generated.ts';

const STATUSES = {
  pending: 'pending',
  allowed: 'approved',
  denied: 'rejected',
  expired: 'rejected',
} as const satisfies Record<PermissionRequestStatus, ApprovalRequest['status']>;

const EPOCH = new Date(0).toISOString();

/**
 * A coding agent's permission question as an approval request: one action per offered answer (allowing approves,
 * denying rejects), a `command` preview of the target. What the approvals center would show for it.
 */
export function permissionAsApproval(part: PermissionRequestPart): ApprovalRequest {
  return {
    id: part.id,
    v: 1,
    tool: part.tool,
    title: part.target,
    reason: null,
    args: { target: part.target, ...(part.cwd === null ? {} : { cwd: part.cwd }) },
    argsHash: part.id,
    preview: { kind: 'command', data: { command: part.target, ...(part.cwd === null ? {} : { cwd: part.cwd }) } },
    risk: 'medium',
    source: 'code',
    requester: { kind: 'code', id: 'agent', name: t('ui.code.parts.kind.permission_request') },
    run: null,
    conversationId: null,
    messageId: null,
    actions: part.options.map((decision) => ({ id: decision, effect: decision === 'deny' ? 'reject' : 'approve' })),
    fields: null,
    meta: {},
    mode: 'live',
    status: STATUSES[part.status],
    assignee: null,
    createdAt: EPOCH,
    expiresAt: null,
    expiryAction: 'reject',
    escalatedAt: null,
    decision: null,
    execution: null,
    policy: null,
  };
}
