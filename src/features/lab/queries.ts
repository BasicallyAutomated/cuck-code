/**
 * The Lab's queries, shared by its hooks (use-lab.ts, CompareView) and its modules' `prefetch` (modules.ts). Light on
 * purpose (no React, no copy): the manifest is part of the entry chunk.
 */
import { queryOptions } from '@tanstack/react-query';
import type { ApiClient } from '../../api/index.ts';

export const LAB_QUERY_KEY = ['lab'] as const;

/** GET /v1/lab: the snapshot every view reads. */
export function labQuery(api: ApiClient) {
  return queryOptions({ queryKey: LAB_QUERY_KEY, queryFn: ({ signal }) => api.getLab({ signal }) });
}

/** The Compare view's model list (GET /v1/models; capability `lab.compare`): fetched once per session. */
export function labModelsQuery(api: ApiClient) {
  return queryOptions({
    queryKey: ['lab', 'models'] as const,
    queryFn: ({ signal }) => api.listModels({ signal }),
    staleTime: Number.POSITIVE_INFINITY,
  });
}
