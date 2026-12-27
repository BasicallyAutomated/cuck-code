/**
 * The policy panel's server state (A3.15-A3.17): one TanStack query over GET /v1/fleet/policy, the dry run (a POST that
 * applies nothing) and the change itself. A change answers the policy as it is now, which replaces the cached one.
 */
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FleetPolicyChangeRequest, FleetPolicyData } from '../../../api/contract/index.ts';
import type { ApiClient } from '../../../api/index.ts';
import { useMutationErrorToast } from '../../../app/mutation-toast.ts';
import { useServices } from '../../../app/services.ts';
import { useCopy } from '../../../copy/index.ts';

export const POLICY_QUERY_KEY = ['fleet', 'policy'] as const;

/** What a worker reports changes slowly under the panel: read it every 30 s while it is open (a change answers at once). */
export const POLICY_REFRESH_MS = 30_000;

export function policyQuery(api: ApiClient) {
  return queryOptions({
    queryKey: POLICY_QUERY_KEY,
    queryFn: ({ signal }) => api.getFleetPolicy({ signal }),
    refetchInterval: POLICY_REFRESH_MS,
  });
}

export function usePolicy() {
  const { api } = useServices();
  return useQuery(policyQuery(api));
}

/** The dry run and the change, each with its own failure toast. */
export function usePolicyChange() {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  return {
    preview: useMutation({
      mutationFn: (request: FleetPolicyChangeRequest) => api.previewFleetPolicy(request),
      onError: toast(t('fleetPolicy.dialog.previewFailed')),
    }),
    apply: useMutation({
      mutationFn: (request: FleetPolicyChangeRequest) => api.setFleetPolicy(request),
      onSuccess: (data: FleetPolicyData) => {
        client.setQueryData(POLICY_QUERY_KEY, data);
        void client.invalidateQueries({ queryKey: ['fleet'], exact: true });
      },
      onError: toast(t('fleetPolicy.dialog.saveFailed')),
    }),
  };
}
