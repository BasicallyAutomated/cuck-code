/** Billing over HTTP (capability `billing`; contract src/api/contract/billing.ts). */
import * as z from 'zod';
import {
  ENTITLEMENT_KEYS,
  METER_IDS,
  type billingApi,
  type InvoiceStatus,
  type SubscriptionStatus,
} from '../../contract/index.ts';
import { cursorPageSchema, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const INTERVALS = ['month', 'year'] as const;
const STATUSES = ['active', 'trialing', 'past_due', 'canceled'] as const satisfies readonly SubscriptionStatus[];
const INVOICE_STATUSES = ['paid', 'open', 'void', 'uncollectible'] as const satisfies readonly InvoiceStatus[];

export const moneySchema = z
  .object({ amountMinor: z.number().int().nonnegative(), currency: z.string().regex(/^[A-Z]{3}$/) })
  .readonly();

export const planSchema = z
  .object({
    id,
    name: z.string(),
    description: z.string(),
    price: z.object({ month: moneySchema.nullable(), year: moneySchema.nullable() }).readonly().nullable(),
    highlights: z.array(z.string()).readonly(),
    entitlements: z.record(z.enum(ENTITLEMENT_KEYS), z.boolean()).readonly(),
    limits: z.record(z.enum(METER_IDS), z.number().nonnegative().nullable()).readonly(),
    recommended: z.boolean(),
  })
  .readonly();

export const planCatalogSchema = z.object({ plans: z.array(planSchema).readonly() }).readonly();

export const paymentMethodSchema = z
  .object({
    brand: z.string(),
    last4: z.string(),
    expMonth: z.number().int().min(1).max(12).nullable(),
    expYear: z.number().int().nullable(),
  })
  .readonly();

export const subscriptionSchema = z
  .object({
    planId: id,
    status: z.enum(STATUSES),
    interval: z.enum(INTERVALS).nullable(),
    currentPeriodEnd: timestamp.nullable(),
    pendingChange: z
      .object({ planId: id, interval: z.enum(INTERVALS).nullable(), effectiveAt: timestamp })
      .readonly()
      .nullable(),
    paymentMethod: paymentMethodSchema.nullable(),
  })
  .readonly();

export const usageMeterSchema = z
  .object({
    id: z.enum(METER_IDS),
    used: z.number().nonnegative(),
    limit: z.number().nonnegative().nullable(),
    resetsAt: timestamp.nullable(),
  })
  .readonly();

export const entitlementsSchema = z
  .object({
    planId: id,
    planName: z.string(),
    features: z.record(z.enum(ENTITLEMENT_KEYS), z.boolean()).readonly(),
    meters: z.array(usageMeterSchema).readonly(),
  })
  .readonly();

export const changePlanRequestSchema = z.object({ planId: id, interval: z.enum(INTERVALS).nullable() }).readonly();

export const planChangeResultSchema = z.union([
  z.object({ status: z.enum(['changed', 'scheduled']), subscription: subscriptionSchema }).readonly(),
  z.object({ status: z.literal('checkout'), url: z.url({ protocol: /^https$/ }) }).readonly(),
]);

export const billingPortalSessionSchema = z.object({ url: z.url({ protocol: /^https$/ }) }).readonly();

export const invoiceSchema = z
  .object({
    id,
    number: z.string(),
    issuedAt: timestamp,
    total: moneySchema,
    status: z.enum(INVOICE_STATUSES),
    url: z.url({ protocol: /^https$/ }).nullable(),
  })
  .readonly();

export const invoicePageSchema = cursorPageSchema(invoiceSchema);

export const billingHttp = {
  getPlans: planCatalogSchema,
  getSubscription: subscriptionSchema,
  getEntitlements: entitlementsSchema,
  changePlan: planChangeResultSchema,
  openBillingPortal: billingPortalSessionSchema,
  listInvoices: invoicePageSchema,
} satisfies HttpRoutesFor<typeof billingApi>;
