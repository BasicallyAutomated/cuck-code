/** Admin › Missing tools: the one read, under the admin query key (an organisation switch refetches it with the rest). */
import { queryOptions, useQuery } from '@tanstack/react-query';
import { useServices } from '../services.ts';
import type { ApiClient } from '../../api/index.ts';

export const CAPABILITY_GAPS_KEY = ['capability-gaps'] as const;

export function capabilityGapsQuery(api: ApiClient) {
  return queryOptions({ queryKey: CAPABILITY_GAPS_KEY, queryFn: ({ signal }) => api.getCapabilityGaps({ signal }) });
}

export function useCapabilityGaps() {
  const { api } = useServices();
  return useQuery(capabilityGapsQuery(api));
}
