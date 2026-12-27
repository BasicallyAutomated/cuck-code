/**
 * The approval presets: how careful and how laid out a card is, as plain data (ApprovalPreset, ../types.ts). Override
 * any field with `defineApprovalPreset(base, overrides)`, or add a preset to a registry (`extendApprovalRegistry`).
 *
 *  - `confirm`: Approve / Reject, the comment on reject, the request's own buttons and "always" scopes;
 *  - `permission`: a coding agent's question (Allow once / Allow for this run / Deny), no comment, no timer;
 *  - `review-edit`: the edit form open from the start; Approve sends the edited arguments;
 *  - `choice`: the request's actions as choices ("Send", "Ask the owner instead", "Reject") with one Confirm;
 *  - `multi-step`: Review → Adjust → Decide, one step at a time (long or unfamiliar requests, small screens);
 *  - `payment`: the amount first, press-and-hold (or confirm) to approve, a reason required to reject;
 *  - `destructive`: the danger edge, a typed phrase to approve, a reason required to reject.
 *
 * `pickApprovalPreset(request)` chooses one from the request when the caller does not.
 */
import type { ApprovalRequest } from '../contract/app-contract.generated.ts';
import { t } from '../adapters/strings.ts';
import type { ApprovalPreset, ApprovalPresetId } from '../types.ts';

const confirm: ApprovalPreset = {
  id: 'confirm',
  kind: () => t('ui.approval.kind.confirm'),
  icon: null,
  layout: 'buttons',
  edit: 'toggle',
  comment: 'on_reject',
  requireCommentOnReject: false,
  confirm: 'action',
  emphasis: 'attention',
  scopes: 'buttons',
  timer: true,
  announce: true,
};

export const APPROVAL_PRESETS: Readonly<Record<ApprovalPresetId, ApprovalPreset>> = {
  confirm,
  permission: {
    ...confirm,
    id: 'permission',
    kind: () => t('ui.approval.kind.permission'),
    icon: 'permissionAsk',
    edit: 'never',
    comment: 'never',
    timer: false,
  },
  'review-edit': {
    ...confirm,
    id: 'review-edit',
    kind: () => t('ui.approval.kind.review'),
    edit: 'open',
  },
  choice: {
    ...confirm,
    id: 'choice',
    kind: () => t('ui.approval.kind.choice'),
    layout: 'choice',
    comment: 'always',
  },
  'multi-step': {
    ...confirm,
    id: 'multi-step',
    kind: () => t('ui.approval.kind.steps'),
    layout: 'steps',
    edit: 'open',
  },
  payment: {
    ...confirm,
    id: 'payment',
    kind: () => t('ui.approval.kind.payment'),
    icon: 'receipt',
    edit: 'never',
    requireCommentOnReject: true,
    confirm: 'hold',
    scopes: 'never',
  },
  destructive: {
    ...confirm,
    id: 'destructive',
    kind: () => t('ui.approval.kind.destructive'),
    icon: 'warning',
    edit: 'never',
    requireCommentOnReject: true,
    confirm: 'typed',
    emphasis: 'danger',
    scopes: 'never',
  },
};

/** A preset from a base (an id or a preset) with some fields changed. */
export function defineApprovalPreset(
  base: ApprovalPresetId | ApprovalPreset,
  overrides: Partial<ApprovalPreset> = {},
): ApprovalPreset {
  const from = typeof base === 'string' ? APPROVAL_PRESETS[base] : base;
  return { ...from, ...overrides };
}

/**
 * The preset a request suggests: a payment preview → `payment`; critical risk or a delete → `destructive`; a plan →
 * `review-edit` (PlanApprovalCard draws plans in the chat); fields to edit → `review-edit`; more than two actions →
 * `choice`; else `confirm`.
 */
export function pickApprovalPreset(request: ApprovalRequest): ApprovalPresetId {
  const { kind, data } = request.preview;
  if (kind === 'payment') return 'payment';
  const deletes =
    kind === 'file_operation' &&
    typeof data === 'object' &&
    data !== null &&
    (data as { readonly operation?: unknown }).operation === 'delete';
  if (request.risk === 'critical' || deletes) return 'destructive';
  if (request.fields !== null || kind === 'plan') return 'review-edit';
  if (request.actions.length > 2) return 'choice';
  return 'confirm';
}
