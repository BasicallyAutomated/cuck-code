/**
 * Billing: plans, the subscription, usage against the plan's limits (entitlements), plan changes and invoices
 * (capability `billing`). The payment provider is the BACKEND's: the app never sees card data. A plan change that
 * needs payment answers a hosted-checkout URL the app opens; managing the payment method opens the provider's
 * customer portal. The provider's webhooks keep the subscription and entitlements current on the server
 * (docs/recipes/connect-billing.md › Backend checklist).
 *
 * Plan names, descriptions and feature bullets are server data (rendered as given). Amounts are integers in the
 * currency's minor unit (cents), the currency an ISO-4217 code.
 */
import type { CursorPage, Id, IsoTimestamp, PageQuery } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export type BillingInterval = 'month' | 'year';

export interface Money {
  /** In the currency's minor unit (1999 = 19.99 USD). */
  readonly amountMinor: number;
  /** ISO 4217 (`USD`, `EUR`). */
  readonly currency: string;
}

/** What a plan's usage is measured in. Add one: here, its zod enum, the mock and the meter registry (src/app/billing). */
export const METER_IDS = ['messages', 'tokens', 'storage', 'seats'] as const;
export type MeterId = (typeof METER_IDS)[number];

/** Features a plan includes or not (plan gates: `useEntitlement(key)`). Same registry rule as meters. */
export const ENTITLEMENT_KEYS = ['attachments', 'advancedModels', 'sharedWorkspaces', 'prioritySupport'] as const;
export type EntitlementKey = (typeof ENTITLEMENT_KEYS)[number];

export interface Plan {
  readonly id: Id;
  readonly name: string;
  readonly description: string;
  /** Price per interval; `null`: no charge (a free plan). A plan sold monthly only has `year: null`. */
  readonly price: { readonly month: Money | null; readonly year: Money | null } | null;
  /** Marketing bullets, in order (data). */
  readonly highlights: readonly string[];
  readonly entitlements: Readonly<Record<EntitlementKey, boolean>>;
  /** Each meter's limit per period; `null`: unlimited. */
  readonly limits: Readonly<Record<MeterId, number | null>>;
  /** The plan to draw the eye to ("Most popular"). At most one. */
  readonly recommended: boolean;
}

export interface PlanCatalog {
  /** Cheapest first: the order upgrades and downgrades are judged by. */
  readonly plans: readonly Plan[];
}

export interface PaymentMethod {
  /** Card brand as the provider names it (`visa`), or another method's kind (`sepa_debit`). Data. */
  readonly brand: string;
  readonly last4: string;
  readonly expMonth: number | null;
  readonly expYear: number | null;
}

export type SubscriptionStatus = 'active' | 'trialing' | 'past_due' | 'canceled';

export interface Subscription {
  readonly planId: Id;
  readonly status: SubscriptionStatus;
  /** `null` on a free plan. */
  readonly interval: BillingInterval | null;
  /** When the current period ends (renews, or a scheduled change takes effect); `null` on a free plan. */
  readonly currentPeriodEnd: IsoTimestamp | null;
  /** A change that takes effect at the period's end (a downgrade, a cancellation: the Free plan). */
  readonly pendingChange: {
    readonly planId: Id;
    readonly interval: BillingInterval | null;
    readonly effectiveAt: IsoTimestamp;
  } | null;
  readonly paymentMethod: PaymentMethod | null;
}

export interface UsageMeter {
  readonly id: MeterId;
  /** Used this period (bytes for storage, a count otherwise). */
  readonly used: number;
  /** `null`: unlimited on this plan. */
  readonly limit: number | null;
  /** When `used` starts again from zero; `null` for meters that do not reset (storage, seats). */
  readonly resetsAt: IsoTimestamp | null;
}

/** What the signed-in user (or their workspace) may do now: the plan's gates and its meters. */
export interface Entitlements {
  readonly planId: Id;
  readonly planName: string;
  readonly features: Readonly<Record<EntitlementKey, boolean>>;
  readonly meters: readonly UsageMeter[];
}

export interface ChangePlanRequest {
  readonly planId: Id;
  /** `null` for a free plan. */
  readonly interval: BillingInterval | null;
}

/**
 * How the server took a plan change:
 *  - `changed`: in effect now (an upgrade charged to the method on file);
 *  - `scheduled`: at the period's end (`subscription.pendingChange`; a downgrade);
 *  - `checkout`: payment is needed first — open `url` (the provider's hosted checkout); the provider's webhook
 *    changes the plan, and the app refetches when the user comes back (`?checkout=success|cancel`, or focus).
 */
export type PlanChangeResult =
  | { readonly status: 'changed' | 'scheduled'; readonly subscription: Subscription }
  | { readonly status: 'checkout'; readonly url: string };

/** A short-lived URL of the provider's customer portal (payment methods, billing address, tax ids). */
export interface BillingPortalSession {
  readonly url: string;
}

export type InvoiceStatus = 'paid' | 'open' | 'void' | 'uncollectible';

export interface Invoice {
  readonly id: Id;
  /** The provider's invoice number (data). */
  readonly number: string;
  readonly issuedAt: IsoTimestamp;
  readonly total: Money;
  readonly status: InvoiceStatus;
  /** The provider's hosted invoice page (PDF download there); `null` while it is a draft. */
  readonly url: string | null;
}

export const billingApi = defineApi({
  endpoints: {
    getPlans: endpoint.get('/v1/billing/plans').returns<PlanCatalog>(),
    getSubscription: endpoint.get('/v1/billing/subscription').returns<Subscription>(),
    /** The plan's gates and the period's usage. Cheap: the app asks on start and after every plan change. */
    getEntitlements: endpoint.get('/v1/billing/entitlements').returns<Entitlements>(),
    changePlan: endpoint.post('/v1/billing/subscription').body<ChangePlanRequest>().returns<PlanChangeResult>(),
    openBillingPortal: endpoint.post('/v1/billing/portal').returns<BillingPortalSession>(),
    /** Ascending by (issuedAt, id) like every collection; the list shows newest first. */
    listInvoices: endpoint.get('/v1/billing/invoices').query<PageQuery>().returns<CursorPage<Invoice>>(),
  },
  client: ({ request }) => ({
    getPlans: (options?: RequestOptions) => request('getPlans', {}, options),
    getSubscription: (options?: RequestOptions) => request('getSubscription', {}, options),
    getEntitlements: (options?: RequestOptions) => request('getEntitlements', {}, options),
    changePlan: (body: ChangePlanRequest, options?: RequestOptions) => request('changePlan', { body }, options),
    openBillingPortal: (options?: RequestOptions) => request('openBillingPortal', {}, options),
    listInvoices: (query: PageQuery, options?: RequestOptions) => request('listInvoices', { query }, options),
  }),
});
