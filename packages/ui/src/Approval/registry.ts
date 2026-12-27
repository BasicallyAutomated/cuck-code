/**
 * The approval registries (ApprovalRegistry, ../types.ts): preview kinds, action kinds, field widgets, risk levels,
 * status words and presets. APPROVAL_REGISTRY is the default; `extendApprovalRegistry(base, additions)` returns a new
 * one (nothing global changes), and ApprovalProvider (./ApprovalProvider.tsx) hands it to the cards below it. Adding a preview kind, a button
 * kind, a field widget, a risk level or a preset: docs/recipes/build-your-own-approval.md.
 */
import { createContext, use } from 'react';
import type { ApprovalActionDef, ApprovalFieldSchema, ApprovalPreview } from '../contract/app-contract.generated.ts';
import { t } from '../adapters/strings.ts';
import type {
  ApprovalActionKind,
  ApprovalPreviewKind,
  ApprovalRegistry,
  ApprovalRegistryAdditions,
  ApprovalRiskLevel,
  ApprovalStatusLabel,
} from '../types.ts';
import { DEFAULT_APPROVAL_FIELDS } from './fields/kinds.ts';
import { APPROVAL_PRESETS } from './presets.ts';
import { DEFAULT_APPROVAL_PREVIEWS } from './previews/kinds.ts';

/** Known action ids (and each effect's fallback, `effect:<effect>`). */
export const DEFAULT_APPROVAL_ACTION_KINDS: Readonly<Record<string, ApprovalActionKind>> = {
  approve: { variant: 'primary', icon: 'check', label: () => t('ui.approval.action.approve'), shortcut: 'a' },
  reject: { variant: 'secondary', icon: 'close', label: () => t('ui.approval.action.reject'), shortcut: 'r' },
  'effect:approve': { variant: 'secondary', icon: 'check' },
  'effect:reject': { variant: 'secondary' },
};

export const DEFAULT_APPROVAL_RISKS: Readonly<Record<string, ApprovalRiskLevel>> = {
  low: { tone: 'neutral', icon: 'info', label: () => t('ui.approval.risk.low'), rank: 0, bulk: true },
  medium: { tone: 'warning', icon: 'warning', label: () => t('ui.approval.risk.medium'), rank: 1, bulk: false },
  high: { tone: 'danger', icon: 'warning', label: () => t('ui.approval.risk.high'), rank: 2, bulk: false },
  critical: { tone: 'danger', icon: 'error', label: () => t('ui.approval.risk.critical'), rank: 3, bulk: false },
};

export const DEFAULT_APPROVAL_STATUSES: Readonly<Record<string, ApprovalStatusLabel>> = {
  pending: { tone: 'accent', label: () => t('ui.approval.status.pending') },
  approved: { tone: 'success', label: () => t('ui.approval.status.approved') },
  rejected: { tone: 'neutral', label: () => t('ui.approval.status.rejected') },
  expired: { tone: 'warning', label: () => t('ui.approval.status.expired') },
  cancelled: { tone: 'neutral', label: () => t('ui.approval.status.cancelled') },
  running: { tone: 'accent', label: () => t('ui.approval.status.running') },
  done: { tone: 'success', label: () => t('ui.approval.status.done') },
  failed: { tone: 'danger', label: () => t('ui.approval.status.failed') },
  submitting: { tone: 'accent', label: () => t('ui.approval.status.submitting') },
  error: { tone: 'danger', label: () => t('ui.approval.status.error') },
};

export const APPROVAL_REGISTRY: ApprovalRegistry = {
  previews: DEFAULT_APPROVAL_PREVIEWS,
  actions: DEFAULT_APPROVAL_ACTION_KINDS,
  fields: DEFAULT_APPROVAL_FIELDS,
  risks: DEFAULT_APPROVAL_RISKS,
  statuses: DEFAULT_APPROVAL_STATUSES,
  presets: APPROVAL_PRESETS,
};

/** A new registry: `base` with each of `additions`' maps merged over its own (later entries win). */
export function extendApprovalRegistry(base: ApprovalRegistry, additions: ApprovalRegistryAdditions): ApprovalRegistry {
  return {
    previews: { ...base.previews, ...additions.previews },
    actions: { ...base.actions, ...additions.actions },
    fields: { ...base.fields, ...additions.fields },
    risks: { ...base.risks, ...additions.risks },
    statuses: { ...base.statuses, ...additions.statuses },
    presets: { ...base.presets, ...additions.presets },
  };
}

export const ApprovalRegistryContext = createContext<ApprovalRegistry>(APPROVAL_REGISTRY);

/** The registry in effect (APPROVAL_REGISTRY outside any ApprovalProvider). */
export function useApprovalRegistry(): ApprovalRegistry {
  return use(ApprovalRegistryContext);
}

/* ── lookups (each with its fallback) ─────────────────────────────────────────────────────────────────────────── */

/** The preview kind that draws `preview` and the data it gets: its own, else key-value (unknown kind, bad data). */
export function previewKindFor(
  registry: ApprovalRegistry,
  preview: ApprovalPreview,
): { readonly kind: ApprovalPreviewKind; readonly known: boolean } {
  const own = registry.previews[preview.kind];
  if (own?.accepts(preview.data) === true) return { kind: own, known: true };
  const fallback = registry.previews['key_value'] ?? DEFAULT_APPROVAL_PREVIEWS['key_value'];
  // The key-value preview always exists in the defaults.
  return { kind: fallback as ApprovalPreviewKind, known: false };
}

/** How an action is drawn: by its id, then by its effect. */
export function actionKindFor(registry: ApprovalRegistry, action: ApprovalActionDef): ApprovalActionKind {
  return (
    registry.actions[action.id] ??
    registry.actions[`effect:${action.effect}`] ?? { variant: action.effect === 'approve' ? 'primary' : 'secondary' }
  );
}

/** A risk level (an unknown one reads as the highest known, with its own name). */
export function riskLevelFor(registry: ApprovalRegistry, risk: string): ApprovalRiskLevel {
  const known = registry.risks[risk];
  if (known !== undefined) return known;
  const highest = Math.max(0, ...Object.values(registry.risks).map((level) => level.rank));
  return {
    tone: 'danger',
    icon: 'warning',
    label: () => t('ui.approval.risk.other', { risk }),
    rank: highest + 1,
    bulk: false,
  };
}

export function statusLabelFor(registry: ApprovalRegistry, status: string): ApprovalStatusLabel {
  return registry.statuses[status] ?? { tone: 'neutral', label: () => t('ui.approval.status.other', { status }) };
}

/** The widget key of a field: `widget` › `format` › `enum` › `type`, the first the registry has. */
export function fieldWidgetKey(registry: ApprovalRegistry, field: ApprovalFieldSchema): string {
  const keys = [field.widget, field.format, field.enum === undefined ? undefined : 'enum', field.type];
  return keys.find((key): key is string => key !== undefined && registry.fields[key] !== undefined) ?? 'string';
}
