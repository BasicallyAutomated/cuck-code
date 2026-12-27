/**
 * Settings › "Plan and usage" (a shell settings section, capability `billing.enabled`; the dialog titles it): the SubscriptionSummary
 * (Change plan opens the plans dialog) and the plan's meters as a UsageMeterList, one StateView over the
 * subscription, the plans (for the plan's name and price) and the entitlements.
 */
import { useQuery } from '@tanstack/react-query';
import { t, type CopyText } from '../../copy/index.ts';
import { Stack, StateView, Text, SubscriptionSummary, UsageMeterList, type UsageMeterItem } from '@cuckcode/ui';
import type { Entitlements, Plan, Subscription } from '../../api/contract/index.ts';
import { useServices } from '../services.ts';
import { formatDate, toAsyncState } from '../shell/index.ts';
import { METERS } from './meters.ts';
import { usePlansDialog } from './plans-dialog.ts';
import { entitlementsQuery, plansQuery, subscriptionQuery } from './queries.ts';

function caption(subscription: Subscription, plans: readonly Plan[]): CopyText | undefined {
  const pending = subscription.pendingChange;
  if (pending !== null) {
    const next = plans.find((plan) => plan.id === pending.planId);
    return t('billing.settings.plan.changes', {
      plan: next?.name ?? pending.planId,
      date: formatDate(pending.effectiveAt),
    });
  }
  return subscription.currentPeriodEnd === null
    ? undefined
    : t('billing.settings.plan.renews', { date: formatDate(subscription.currentPeriodEnd) });
}

function meterItems(entitlements: Entitlements): readonly UsageMeterItem[] {
  return entitlements.meters.map((meter) => {
    const definition = METERS[meter.id];
    return {
      id: meter.id,
      label: definition.label(),
      used: meter.used,
      limit: meter.limit,
      format: definition.format,
      showLevel: definition.limits,
      ...(meter.resetsAt === null
        ? {}
        : { caption: t('billing.settings.plan.resets', { date: formatDate(meter.resetsAt) }) }),
    };
  });
}

export function Component() {
  const { api } = useServices();
  const plansDialog = usePlansDialog();
  const subscription = useQuery(subscriptionQuery(api));
  const plans = useQuery(plansQuery(api));
  const entitlements = useQuery(entitlementsQuery(api));
  const queries = [subscription, plans, entitlements] as const;
  const loaded =
    subscription.data && plans.data && entitlements.data
      ? { subscription: subscription.data, plans: plans.data.plans, entitlements: entitlements.data }
      : undefined;
  const failed = queries.find((query) => query.status === 'error');
  const state = toAsyncState(
    { status: loaded ? 'success' : failed ? 'error' : 'pending', data: loaded, error: failed?.error },
    () => {
      for (const query of queries) void query.refetch();
    },
  );
  return (
    <Stack gap="4">
      <Text tone="muted" size="sm">
        {t('billing.settings.plan.description')}
      </Text>
      <StateView
        isEmpty={(data) => data.plans.length === 0}
        empty={{
          title: t('billing.plans.empty.title'),
          description: t('billing.plans.empty.description'),
          icon: 'collection',
        }}
        state={state}
        label={t('billing.settings.plan.loading')}
        errorTitle={t('billing.settings.plan.errorTitle')}
      >
        {(data) => {
          const plan = data.plans.find((entry) => entry.id === data.subscription.planId);
          const interval = data.subscription.interval;
          const price = plan?.price == null || interval === null ? null : plan.price[interval];
          const note = caption(data.subscription, data.plans);
          return (
            <Stack gap="5">
              <SubscriptionSummary
                headingLevel={4}
                planName={plan?.name ?? data.entitlements.planName}
                status={data.subscription.status}
                price={price}
                interval={interval}
                {...(note === undefined ? {} : { caption: note })}
                actions={[
                  {
                    id: 'change',
                    label: t('billing.settings.plan.change'),
                    variant: 'primary',
                    onSelect: () => {
                      plansDialog.show('settings');
                    },
                  },
                ]}
              />
              <UsageMeterList label={t('billing.settings.plan.usage')} meters={meterItems(data.entitlements)} />
            </Stack>
          );
        }}
      </StateView>
    </Stack>
  );
}
