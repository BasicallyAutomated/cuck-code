/**
 * The meter and entitlement registries: how each usage meter and plan gate of the contract (METER_IDS,
 * ENTITLEMENT_KEYS in src/api/contract/billing.ts) is named and written. Adding a meter or a gate is one entry
 * here (the Record types make a missing one a compile error), its copy in src/copy/en/billing.ts, and the
 * contract's list (docs/recipes/connect-billing.md › Add a meter).
 */
import type { EntitlementKey, MeterId } from '../../api/contract/index.ts';
import { t, type CopyText } from '../../copy/index.ts';
import type { UsageFormat } from '@cuckcode/ui';

export interface MeterDefinition {
  /** Its name in lists and notices (`billing.meters.<id>`). */
  readonly label: () => CopyText;
  readonly format: UsageFormat;
  /** `false` for a capacity (seats): reaching it is not a warning (UsageMeter `showLevel`), nor a hard stop. */
  readonly limits: boolean;
}

export const METERS: Readonly<Record<MeterId, MeterDefinition>> = {
  messages: { label: () => t('billing.meters.messages'), format: 'count', limits: true },
  tokens: { label: () => t('billing.meters.tokens'), format: 'count', limits: true },
  storage: { label: () => t('billing.meters.storage'), format: 'bytes', limits: true },
  seats: { label: () => t('billing.meters.seats'), format: 'count', limits: false },
};

export const ENTITLEMENT_LABELS: Readonly<Record<EntitlementKey, () => CopyText>> = {
  attachments: () => t('billing.entitlements.attachments'),
  advancedModels: () => t('billing.entitlements.advancedModels'),
  sharedWorkspaces: () => t('billing.entitlements.sharedWorkspaces'),
  prioritySupport: () => t('billing.entitlements.prioritySupport'),
};
