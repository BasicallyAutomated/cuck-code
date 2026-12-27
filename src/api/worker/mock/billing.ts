/**
 * Billing's mock fragment: the subscription lives in this closure, so a plan change shows at once in the
 * subscription, the entitlements (that plan's usage fixture: src/mocks/billing.mock.ts) and the plans dialog.
 *
 * The mock applies every change at once (`changed`), except a paid plan without a card on file, which answers the
 * provider's hosted checkout (`checkout`). A real provider usually schedules downgrades for the period's end
 * (`scheduled`, `pendingChange`); the app handles all three (tests/unit/billing/plans.test.tsx).
 */
import type { billingApi, Plan, Subscription } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { billingErrors, CHECKOUT_URL, entitlementsFor, invoiceKey } from '../../../mocks/billing.mock.ts';
import { arraySequence } from '../../../mocks/paginate.ts';
import { logParamsOf } from '../backend.ts';
import type { MockFeature } from './context.ts';

export const createBillingMock: MockFeature<typeof billingApi> = (mock) => {
  const { getPlans, getSubscription, getEntitlements, changePlan, openBillingPortal, listInvoices } =
    mock.data.endpoints;
  const plans = getPlans.populated.plans;
  let subscription: Subscription = getSubscription.populated;
  let seeded = false;
  const planOf = (id: string): Plan | undefined => plans.find((plan) => plan.id === id);

  return {
    getPlans: (_params, ctx) =>
      mock.query('getPlans', undefined, null, ctx, getPlans, (mode) => (mode === 'empty' ? getPlans.empty : { plans })),
    getSubscription: (_params, ctx) =>
      mock.query('getSubscription', undefined, null, ctx, getSubscription, (mode) => {
        // `empty` is a new account (free, no card): it seeds the state once, so changes still show after.
        if (mode === 'empty' && !seeded) subscription = getSubscription.empty;
        seeded = true;
        return subscription;
      }),
    getEntitlements: (_params, ctx) =>
      mock.query('getEntitlements', undefined, null, ctx, getEntitlements, (mode) => {
        const plan = planOf(subscription.planId);
        return mode === 'empty' || plan === undefined ? getEntitlements.empty : entitlementsFor(plan);
      }),
    changePlan: ({ body }, ctx) =>
      mock.mutation('changePlan', { planId: body.planId, interval: body.interval }, ctx, changePlan, () => {
        const plan = planOf(body.planId);
        if (plan === undefined) throw new ApiFailure(billingErrors.planNotFound.error);
        const paid = plan.price !== null;
        if (paid && subscription.paymentMethod === null) return { status: 'checkout' as const, url: CHECKOUT_URL };
        subscription = {
          ...subscription,
          planId: plan.id,
          interval: paid ? (body.interval ?? 'month') : null,
          status: 'active',
          pendingChange: null,
        };
        return { status: 'changed' as const, subscription };
      }),
    openBillingPortal: (_params, ctx) =>
      mock.mutation('openBillingPortal', null, ctx, openBillingPortal, () => openBillingPortal.success),
    listInvoices: (params, ctx) =>
      mock.query('listInvoices', undefined, logParamsOf(params), ctx, listInvoices, (mode) =>
        mode === 'empty'
          ? listInvoices.empty
          : mock.page(arraySequence(listInvoices.populated.data, invoiceKey), params.query),
      ),
  };
};
