/**
 * Billing's queries (capability `billing`): one place owns each key and request, so the settings sections, the
 * plans dialog, the plan gates and the limit notices share one cache entry each. After any plan change,
 * `invalidateBilling()` refetches them all.
 *
 * The subscription and the entitlements refetch when the window regains focus (while stale): the user may come
 * back from the payment provider's hosted checkout, whose webhook has changed the plan meanwhile.
 */
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import type { ApiClient } from '../../api/index.ts';

export const BILLING_KEY = ['billing'] as const;

export const plansQuery = (api: ApiClient) =>
  queryOptions({
    queryKey: [...BILLING_KEY, 'plans'],
    queryFn: ({ signal }) => api.getPlans({ signal }),
    staleTime: 10 * 60_000,
  });

export const subscriptionQuery = (api: ApiClient) =>
  queryOptions({
    queryKey: [...BILLING_KEY, 'subscription'],
    queryFn: ({ signal }) => api.getSubscription({ signal }),
    refetchOnWindowFocus: true,
  });

export const entitlementsQuery = (api: ApiClient) =>
  queryOptions({
    queryKey: [...BILLING_KEY, 'entitlements'],
    queryFn: ({ signal }) => api.getEntitlements({ signal }),
    refetchOnWindowFocus: true,
  });

/** How many invoices a page of the list asks for. */
export const INVOICE_PAGE_SIZE = 12;

export const invoicesQueryKey = [...BILLING_KEY, 'invoices'] as const;

export function invalidateBilling(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: BILLING_KEY });
}
