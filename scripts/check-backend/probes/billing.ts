/**
 * Probes for billing (src/api/contract/billing.ts): with `--writes`, the customer portal is opened (a short-lived URL,
 * nothing changes). A plan change is not probed: it moves what an account pays.
 */
import type { Probes } from './types.ts';

export const billingProbes: Probes = {
  // The spend report needs its window, time zone, bucket and grouping (src/api/contract/spend.ts).
  getSpendReport: {
    query: () => ({
      from: new Date(Date.now() - 7 * 86_400_000).toISOString(),
      to: new Date().toISOString(),
      tz: 'UTC',
      bucket: 'day',
      groupBy: 'system',
    }),
  },
  openBillingPortal: { write: { body: () => ({}) } },
};
