/** AI accounts' query keys and options, shared by the panels' hooks and (later) a manifest `prefetch`. Light: no React. */
import { queryOptions } from '@tanstack/react-query';
import type { AiBilledToQuery, Id } from '../../api/contract/index.ts';
import type { ApiClient } from '../../api/index.ts';

export const AI_ACCOUNTS_KEY = ['ai-accounts'] as const;
export const AI_POOLS_KEY = ['ai-pools'] as const;
export const AI_REPORT_KEY = ['ai-report'] as const;

export const aiAccountsQuery = (api: ApiClient) =>
  queryOptions({ queryKey: AI_ACCOUNTS_KEY, queryFn: ({ signal }) => api.listAiAccounts({ signal }) });

export const aiPoolsQuery = (api: ApiClient) =>
  queryOptions({ queryKey: AI_POOLS_KEY, queryFn: ({ signal }) => api.listAiPools({ signal }) });

export const aiBilledToQuery = (api: ApiClient, query: AiBilledToQuery) =>
  queryOptions({
    queryKey: ['ai-billed-to', query.projectId ?? null, AI_ACCOUNTS_KEY, AI_POOLS_KEY] as const,
    queryFn: ({ signal }) => api.getAiBilledTo(query, { signal }),
  });

export const aiUsageQuery = (api: ApiClient, accountId: Id) =>
  queryOptions({
    queryKey: ['ai-usage', accountId] as const,
    queryFn: ({ signal }) => api.getAiAccountUsage(accountId, { signal }),
  });

export const aiReportQuery = (api: ApiClient) =>
  queryOptions({ queryKey: AI_REPORT_KEY, queryFn: ({ signal }) => api.getAiAccountReport({ signal }) });

/** Where the live models come from (Settings › My AI accounts): each key's last listing. */
export const MODEL_LISTING_KEY = ['model-listing'] as const;

export const modelListingQuery = (api: ApiClient) =>
  queryOptions({ queryKey: MODEL_LISTING_KEY, queryFn: ({ signal }) => api.getModelListing({ signal }) });
