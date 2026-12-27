/**
 * Stub data for billing (GET /v1/billing/… and the plan change). ALL billing mock data lives here.
 *
 * The mock user is on Plus, paid monthly with a card on file, comfortably within every limit (no notice shows
 * anywhere by default). Each plan has its own usage fixture (BILLING_USAGE), so a plan change in the mock shows
 * that plan's situation at once: moving to Free shows the limits UX — messages spent (the hard stop above the
 * chat composer), tokens past 80 % (a soft warning), storage nearly full (the Files upload warns).
 */
import type {
  CursorPage,
  Entitlements,
  EntitlementKey,
  Invoice,
  MeterId,
  Plan,
  PlanCatalog,
  PlanChangeResult,
  Subscription,
  BillingPortalSession,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import { wholePage, type SortKey } from './paginate.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const DAY = 24 * 60 * 60_000;
const at = (daysFromEpoch: number) => new Date(MOCK_EPOCH_MS + daysFromEpoch * DAY).toISOString();
const GB = 1_000_000_000;
const usd = (amountMinor: number) => ({ amountMinor, currency: 'USD' });

const ALL: Readonly<Record<EntitlementKey, boolean>> = {
  attachments: true,
  advancedModels: true,
  sharedWorkspaces: true,
  prioritySupport: true,
};

export const BILLING_PLANS: readonly Plan[] = [
  {
    id: 'plan-free',
    name: 'Free',
    description: 'For trying {appName} out.',
    price: null,
    highlights: ['50 messages a month', 'The standard model', '1 GB of file storage'],
    entitlements: { attachments: false, advancedModels: false, sharedWorkspaces: false, prioritySupport: false },
    limits: { messages: 50, tokens: 100_000, storage: GB, seats: 1 },
    recommended: false,
  },
  {
    id: 'plan-plus',
    name: 'Plus',
    description: 'For everyday work on your own.',
    price: { month: usd(2000), year: usd(19200) },
    highlights: ['1,000 messages a month', 'Every model, files in chat', '10 GB of file storage'],
    entitlements: { ...ALL, sharedWorkspaces: false, prioritySupport: false },
    limits: { messages: 1000, tokens: 2_000_000, storage: 10 * GB, seats: 1 },
    recommended: true,
  },
  {
    id: 'plan-team',
    name: 'Team',
    description: 'For teams who share their work.',
    price: { month: usd(3000), year: usd(28800) },
    highlights: ['Unlimited messages', 'Shared workspaces', '100 GB per team', 'Priority support'],
    entitlements: ALL,
    limits: { messages: null, tokens: 10_000_000, storage: 100 * GB, seats: 10 },
    recommended: false,
  },
];

/** Usage per plan id (the mock shows the plan's own situation after a change). */
export const BILLING_USAGE: Readonly<Record<string, Readonly<Record<MeterId, number>>>> = {
  'plan-free': { messages: 50, tokens: 86_000, storage: 0.9 * GB, seats: 1 },
  'plan-plus': { messages: 312, tokens: 820_000, storage: 3.4 * GB, seats: 1 },
  'plan-team': { messages: 4_210, tokens: 3_600_000, storage: 41 * GB, seats: 6 },
};

/** When the monthly meters (messages, tokens) start again. */
export const USAGE_RESETS_AT = at(12);

export const MOCK_CARD = { brand: 'visa', last4: '4242', expMonth: 8, expYear: 2028 } as const;

export const SUBSCRIPTION: Subscription = {
  planId: 'plan-plus',
  status: 'active',
  interval: 'month',
  currentPeriodEnd: USAGE_RESETS_AT,
  pendingChange: null,
  paymentMethod: MOCK_CARD,
};

/** The usage meters of a plan (BILLING_USAGE against its limits). */
export function entitlementsFor(plan: Plan): Entitlements {
  const used = BILLING_USAGE[plan.id] ?? { messages: 0, tokens: 0, storage: 0, seats: 1 };
  const meters = (['messages', 'tokens', 'storage', 'seats'] as const).map((id) => ({
    id,
    used: used[id],
    limit: plan.limits[id],
    resetsAt: id === 'messages' || id === 'tokens' ? USAGE_RESETS_AT : null,
  }));
  return { planId: plan.id, planName: plan.name, features: plan.entitlements, meters };
}

const PLUS = BILLING_PLANS[1] as Plan;
const FREE = BILLING_PLANS[0] as Plan;

/** Paid monthly since the mock user joined; newest last (ascending like every collection). */
const INVOICES: readonly Invoice[] = [-150, -120, -90, -60, -30, 0].map((day, index) => ({
  id: `inv-00${String(index + 1)}`,
  number: `A1B2C3-000${String(index + 1)}`,
  issuedAt: at(day - 18),
  total: usd(2000),
  status: index === 5 ? 'open' : 'paid',
  url: `https://invoice.example.com/i/inv-00${String(index + 1)}`,
}));

export const invoiceKey = (invoice: Invoice): SortKey => [invoice.issuedAt, invoice.id];

/** The provider's hosted pages the mock answers (the app opens them in the browser). */
export const CHECKOUT_URL = 'https://checkout.example.com/c/pay/mock-session';
export const PORTAL_URL = 'https://billing.example.com/p/session/mock';

export function createBillingMocks() {
  return {
    getPlans: {
      populated: { plans: BILLING_PLANS },
      // No plans offered (a store that has not set its catalog up): the settings and the dialog say so.
      empty: { plans: [] },
      error: apiError('unavailable', 'Billing service unavailable.', 'mock-req-get-plans', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<PlanCatalog>,
    getSubscription: {
      populated: SUBSCRIPTION,
      // A new account: the free plan, no card.
      empty: { ...SUBSCRIPTION, planId: FREE.id, interval: null, currentPeriodEnd: null, paymentMethod: null },
      error: apiError('unavailable', 'Billing service unavailable.', 'mock-req-get-subscription', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<Subscription>,
    getEntitlements: {
      populated: entitlementsFor(PLUS),
      // A new account on the free plan with nothing used yet.
      empty: { ...entitlementsFor(FREE), meters: entitlementsFor(FREE).meters.map((meter) => ({ ...meter, used: 0 })) },
      error: apiError('unavailable', 'Billing service unavailable.', 'mock-req-get-entitlements', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<Entitlements>,
    changePlan: {
      success: { status: 'changed', subscription: SUBSCRIPTION },
      error: apiError('server', 'Could not change the plan.', 'mock-req-change-plan', true),
    } satisfies MockMutationVariants<PlanChangeResult>,
    openBillingPortal: {
      success: { url: PORTAL_URL },
      error: apiError('unavailable', 'The billing portal is unavailable.', 'mock-req-billing-portal', true),
    } satisfies MockMutationVariants<BillingPortalSession>,
    listInvoices: {
      populated: wholePage(INVOICES),
      empty: wholePage<Invoice>([]),
      error: apiError('unavailable', 'Billing service unavailable.', 'mock-req-list-invoices', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CursorPage<Invoice>>,
    // @gen:mock-variants
  };
}

/** The backend's own refusal: a plan id the catalog does not have. */
export const billingErrors = {
  planNotFound: apiError('not_found', 'No such plan.', 'mock-req-not-found-plan', false),
};
