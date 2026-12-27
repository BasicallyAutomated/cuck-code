/**
 * The plans dialog (`?plans`, capability `billing.enabled`): the PricingTable over GET /v1/billing/plans and the
 * subscription, one StateView for both. Choosing a plan:
 *  - a cheaper plan asks first (useConfirm: what changes);
 *  - then POST /v1/billing/subscription answers `changed` (a toast, billing refetched, the dialog closes),
 *    `scheduled` (a toast with the date) or `checkout` (the provider's hosted checkout opens in the browser; the
 *    plan changes when the provider's webhook reaches the server, and the app refetches on return or focus).
 * The Monthly / Yearly switch shows while the flag `billing.annualPlans` is on and a plan is sold yearly.
 * A `reason` in the URL (a meter, an entitlement) says why the user is here, in a Callout above the plans.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ENTITLEMENT_KEYS, METER_IDS, type BillingInterval, type Plan } from '../../api/contract/index.ts';
import { t, type CopyText } from '../../copy/index.ts';
import { Callout, Dialog, PricingTable, Stack, StateView, useConfirm, useToast, type ActionSpec } from '@cuckcode/ui';
import { track } from '../analytics/track.ts';
import { useFlag } from '../flags/use-flag.ts';
import { useServices } from '../services.ts';
import { formatDate, toApiErrorBody, toAsyncState, useShellLayout } from '../shell/index.ts';
import { ENTITLEMENT_LABELS, METERS } from './meters.ts';
import { invalidateBilling, plansQuery, subscriptionQuery } from './queries.ts';

export interface PlansDialogProps {
  readonly open: boolean;
  readonly reason: string;
  readonly onClose: () => void;
}

const isMeter = (value: string): value is (typeof METER_IDS)[number] =>
  (METER_IDS as readonly string[]).includes(value);
const isEntitlement = (value: string): value is (typeof ENTITLEMENT_KEYS)[number] =>
  (ENTITLEMENT_KEYS as readonly string[]).includes(value);

function reasonText(reason: string): CopyText | null {
  if (isMeter(reason)) return t('billing.plans.reason.meter', { meter: METERS[reason].label() });
  if (isEntitlement(reason)) return t('billing.plans.reason.entitlement', { feature: ENTITLEMENT_LABELS[reason]() });
  return null;
}

/** The plan's price per month, for ordering (free first). */
const monthly = (plan: Plan): number => plan.price?.month?.amountMinor ?? (plan.price?.year?.amountMinor ?? 0) / 12;

export function PlansDialog({ open, reason, onClose }: PlansDialogProps) {
  const { api, platform } = useServices();
  const queryClient = useQueryClient();
  const { layout } = useShellLayout();
  const toast = useToast();
  const confirm = useConfirm();
  const annual = useFlag('billing.annualPlans');
  const plans = useQuery({ ...plansQuery(api), enabled: open });
  const subscription = useQuery({ ...subscriptionQuery(api), enabled: open });
  const [chosenInterval, setInterval] = useState<BillingInterval | null>(null);
  const change = useMutation({
    mutationFn: (choice: { readonly plan: Plan; readonly interval: BillingInterval | null }) =>
      api.changePlan({ planId: choice.plan.id, interval: choice.interval }),
  });

  const why = reasonText(reason);
  const loaded =
    plans.data !== undefined && subscription.data !== undefined
      ? { plans: plans.data.plans, subscription: subscription.data }
      : undefined;
  const failed = plans.status === 'error' ? plans : subscription;
  const state = toAsyncState(
    { status: loaded ? 'success' : failed.status === 'error' ? 'error' : 'pending', data: loaded, error: failed.error },
    () => {
      void plans.refetch();
      void subscription.refetch();
    },
  );

  const choose = async (plan: Plan, current: Plan | undefined, interval: BillingInterval): Promise<void> => {
    const paidInterval = plan.price === null ? null : interval;
    if (current !== undefined && monthly(plan) < monthly(current)) {
      const ok = await confirm({
        title: t('billing.plans.confirmDowngrade.title', { plan: plan.name }),
        description: t('billing.plans.confirmDowngrade.description', { plan: plan.name }),
        confirmLabel: t('billing.plans.confirmDowngrade.confirm'),
      });
      if (!ok) return;
    }
    track('plan_change_started', { plan: plan.id, interval: paidInterval ?? 'none' });
    change.mutate(
      { plan, interval: paidInterval },
      {
        onSuccess: (result) => {
          track('plan_change_finished', { plan: plan.id, outcome: result.status });
          void invalidateBilling(queryClient);
          if (result.status === 'checkout') {
            void platform.openExternal(result.url);
            toast.show({
              title: t('billing.plans.done.checkout'),
              description: t('billing.plans.done.checkoutDescription'),
            });
            return;
          }
          const pending = result.subscription.pendingChange;
          toast.show({
            tone: 'success',
            title:
              result.status === 'scheduled' && pending !== null
                ? t('billing.plans.done.scheduled', { plan: plan.name, date: formatDate(pending.effectiveAt) })
                : t('billing.plans.done.changed', { plan: plan.name }),
          });
          onClose();
        },
        onError: (error) => {
          toast.show({
            tone: 'danger',
            title: t('billing.plans.failed'),
            description: t(`errors.code.${toApiErrorBody(error).code}`),
          });
        },
      },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('billing.plans.title')}
      description={t('billing.plans.description')}
      size={layout === 'compact' ? 'full' : 'lg'}
    >
      <Stack gap="5">
        {why === null ? null : <Callout tone="accent">{why}</Callout>}
        <StateView
          state={state}
          isEmpty={(data) => data.plans.length === 0}
          empty={{ title: t('billing.plans.empty.title'), description: t('billing.plans.empty.description') }}
          label={t('billing.plans.loading')}
          errorTitle={t('billing.plans.errorTitle')}
        >
          {({ plans: list, subscription: current }) => {
            const currentPlan = list.find((plan) => plan.id === current.planId);
            const yearly = annual && list.some((plan) => plan.price?.year != null);
            const interval: BillingInterval = yearly ? (chosenInterval ?? current.interval ?? 'month') : 'month';
            const actionsFor = (plan: { readonly id: string }): readonly ActionSpec[] => {
              const target = list.find((entry) => entry.id === plan.id);
              if (target === undefined) return [];
              if (target.id === current.planId && (target.price === null || current.interval === interval)) {
                return [
                  {
                    id: 'current',
                    label: t('billing.plans.action.current'),
                    onSelect: () => undefined,
                    disabled: true,
                  },
                ];
              }
              const cheaper = currentPlan !== undefined && monthly(target) < monthly(currentPlan);
              return [
                {
                  id: 'choose',
                  label: cheaper
                    ? t('billing.plans.action.downgrade', { plan: target.name })
                    : t('billing.plans.action.upgrade', { plan: target.name }),
                  variant: cheaper ? 'secondary' : 'primary',
                  loading: change.isPending && change.variables.plan.id === target.id,
                  disabled: change.isPending,
                  onSelect: () => {
                    void choose(target, currentPlan, interval);
                  },
                },
              ];
            };
            return (
              <PricingTable
                label={t('billing.plans.label')}
                plans={list}
                interval={interval}
                {...(yearly ? { onIntervalChange: setInterval } : {})}
                currentPlanId={current.planId}
                actionsFor={actionsFor}
              />
            );
          }}
        </StateView>
      </Stack>
    </Dialog>
  );
}
