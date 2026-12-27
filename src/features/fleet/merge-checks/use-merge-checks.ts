/** The Merge checks panel's server state: one TanStack query over /v1/fleet/merge-checks (ledger A3.31). */
import { useQuery } from '@tanstack/react-query';
import { useServices } from '../../../app/services.ts';
import { FLEET_QUERY_KEY } from '../queries.ts';

/** Merges land minutes apart: read it once a minute while the board is open. */
export const MERGE_CHECKS_REFRESH_MS = 60_000;

export function useMergeChecks() {
  const { api } = useServices();
  return useQuery({
    queryKey: [...FLEET_QUERY_KEY, 'merge-checks'],
    queryFn: ({ signal }) => api.getMergeChecks({ signal }),
    refetchInterval: MERGE_CHECKS_REFRESH_MS,
  });
}
