/**
 * Plan gates and usage limits for any feature (capability `billing`):
 *  - `useEntitlement(key)`: whether the plan includes a feature, and `upgrade()` to open the plans dialog
 *    explaining it. Allowed while billing is switched off, and while the entitlements load or fail (the server
 *    enforces its plans; the client gate is a courtesy, never the lock).
 *  - `useUsageLimit(meters)`: the most used of some meters and its level (`ok`, `warning`, `reached`).
 *  - `useUsageLimitNotice(meters)`: that as a LimitNotice (soft warning, or a hard stop with Upgrade) plus
 *    `blocked`, for the page to disable the action the meter counts (`billing.limits`).
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect, type ReactNode } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { EntitlementKey, MeterId, UsageMeter } from '../../api/contract/index.ts';
import { t } from '../../copy/index.ts';
import { LimitNotice, usageLevel, usageText, type UsageLevel } from '@cuckcode/ui';
import { track } from '../analytics/track.ts';
import { useServices } from '../services.ts';
import { formatDate } from '../shell/format.ts';
import { METERS } from './meters.ts';
import { usePlansDialog } from './plans-dialog.ts';
import { entitlementsQuery } from './queries.ts';

const BILLING: boolean = CAPABILITIES.billing.enabled;
const LIMITS: boolean = CAPABILITIES.billing.enabled && CAPABILITIES.billing.limits;

export function useEntitlements(enabled: boolean = BILLING) {
  const { api } = useServices();
  return useQuery({ ...entitlementsQuery(api), enabled });
}

export interface EntitlementGate {
  readonly allowed: boolean;
  /** Opens the plans dialog, saying which plans include the feature. */
  readonly upgrade: () => void;
}

export function useEntitlement(key: EntitlementKey, enabled: boolean = BILLING): EntitlementGate {
  const { data } = useEntitlements(enabled);
  const plans = usePlansDialog();
  return {
    allowed: !enabled || data?.features[key] !== false,
    upgrade: () => {
      plans.show(key);
    },
  };
}

export interface UsageLimit {
  readonly meter: UsageMeter;
  readonly level: UsageLevel;
}

const RANK: Readonly<Record<UsageLevel, number>> = { ok: 0, warning: 1, reached: 2 };

/** The most used of `meters` (by level, then share), or null while unknown, unlimited or switched off. */
export function useUsageLimit(meters: readonly MeterId[], enabled: boolean = LIMITS): UsageLimit | null {
  const { data } = useEntitlements(enabled);
  if (!enabled || data === undefined) return null;
  let worst: UsageLimit | null = null;
  for (const meter of data.meters) {
    if (!meters.includes(meter.id) || meter.limit === null || !METERS[meter.id].limits) continue;
    const level = usageLevel(meter.used, meter.limit);
    const share = meter.limit > 0 ? meter.used / meter.limit : 1;
    const worstShare = worst?.meter.limit ? worst.meter.used / worst.meter.limit : 0;
    if (worst === null || RANK[level] > RANK[worst.level] || (level === worst.level && share > worstShare)) {
      worst = { meter, level };
    }
  }
  return worst;
}

export interface UsageLimitNotice {
  /** The meter is spent: the action it counts should be refused (the server would refuse it too). */
  readonly blocked: boolean;
  /** The notice to show near that action, or null. */
  readonly notice: ReactNode;
}

/** A LimitNotice for the most used of `meters`: a soft warning from 80 %, a hard stop with Upgrade at 100 %. */
export function useUsageLimitNotice(meters: readonly MeterId[], enabled: boolean = LIMITS): UsageLimitNotice {
  const limit = useUsageLimit(meters, enabled);
  const plans = usePlansDialog();
  const level = limit?.level ?? 'ok';
  const meterId = limit?.meter.id;
  useEffect(() => {
    if (meterId !== undefined && level !== 'ok') track('limit_shown', { meter: meterId, level });
  }, [meterId, level]);
  if (limit === null || limit.level === 'ok' || limit.meter.limit === null) return { blocked: false, notice: null };
  const { meter } = limit;
  const max = limit.meter.limit;
  const definition = METERS[meter.id];
  const name = definition.label();
  const used = usageText(meter.used, meter.limit, definition.format);
  const reached = limit.level === 'reached';
  const title = reached
    ? t('billing.limit.reached.title', { meter: name })
    : t('billing.limit.warning.title', { meter: name });
  const description = reached
    ? meter.resetsAt === null
      ? t('billing.limit.reached.description', { usage: used })
      : t('billing.limit.reached.resets', { usage: used, date: formatDate(meter.resetsAt) })
    : t('billing.limit.warning.description', { usage: used });
  return {
    blocked: reached,
    notice: (
      <LimitNotice
        level={limit.level}
        title={title}
        description={description}
        usage={{
          label: t('billing.limit.usage', { meter: name }),
          used: meter.used,
          limit: max,
          valueText: used,
        }}
        action={{
          id: 'upgrade',
          label: t('billing.limit.upgrade'),
          onSelect: () => {
            plans.show(meter.id);
          },
        }}
      />
    ),
  };
}
