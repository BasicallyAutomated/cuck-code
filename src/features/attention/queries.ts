/** The attention page's requests: the inbox (it files what is new first), one batch of questions, and the morning brief. */
import { queryOptions } from '@tanstack/react-query';
import type { ApiClient } from '../../api/index.ts';
import { ATTENTION_BADGE_KEY, ATTENTION_KEY } from './keys.ts';

export const inboxQuery = (api: ApiClient, state: 'open' | 'all' = 'open') =>
  queryOptions({
    queryKey: [...ATTENTION_KEY, 'inbox', state] as const,
    queryFn: ({ signal }) => api.getAttention({ state }, { signal }),
    // The inbox is a live list: a returning tab shows what waits now.
    staleTime: 15_000,
  });

export const badgeQuery = (api: ApiClient) =>
  queryOptions({
    queryKey: ATTENTION_BADGE_KEY,
    queryFn: ({ signal }) => api.getAttentionBadge({ signal }),
  });

export const batchQuery = (api: ApiClient, batchId: string) =>
  queryOptions({
    queryKey: [...ATTENTION_KEY, 'batch', batchId] as const,
    queryFn: ({ signal }) => api.getAttentionBatch(batchId, { signal }),
  });

export const briefQuery = (api: ApiClient) =>
  queryOptions({
    queryKey: [...ATTENTION_KEY, 'brief'] as const,
    queryFn: ({ signal }) => api.getMorningBrief({ signal }),
  });
