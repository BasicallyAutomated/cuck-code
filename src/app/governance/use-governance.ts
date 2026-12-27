/**
 * Settings › Governance: the reads and the writes, under one query key (L.11 moved it from the admin console; compute
 * quotas went with the quotas module). Each write puts its answer straight into its read's cache; a failure shows the
 * standard toast (src/app/mutation-toast.ts).
 */
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AiPolicy,
  AiPolicyView,
  GovernanceBlockInput,
  GovernanceBlockList,
  SafetyPolicy,
  SafetyScansPage,
  UpdateWebSearchSettingRequest,
  WebSearchSettingView,
} from '../../api/contract/index.ts';
import type { ApiClient } from '../../api/index.ts';
import { useMutationErrorToast } from '../mutation-toast.ts';
import { useServices } from '../services.ts';
import { LOCALE, useCopy } from '../../copy/index.ts';

export const GOVERNANCE_KEY = ['governance'] as const;
const SAFETY_KEY = [...GOVERNANCE_KEY, 'safety'] as const;
const AI_POLICY_KEY = [...GOVERNANCE_KEY, 'ai-policy'] as const;
const WEB_SEARCH_KEY = [...GOVERNANCE_KEY, 'web-search'] as const;
const ORG_BLOCKS_KEY = [...GOVERNANCE_KEY, 'org-blocks'] as const;

export const safetyQuery = (api: ApiClient) =>
  queryOptions({ queryKey: SAFETY_KEY, queryFn: ({ signal }) => api.getSafetyScans({ signal }) });
export const costsQuery = (api: ApiClient, period: string) =>
  queryOptions({
    queryKey: [...GOVERNANCE_KEY, 'costs', period],
    queryFn: ({ signal }) => api.getCostReport({ period }, { signal }),
  });
export const tiersQuery = (api: ApiClient, period: string) =>
  queryOptions({
    queryKey: [...GOVERNANCE_KEY, 'tiers', period],
    queryFn: ({ signal }) => api.getTierReport({ period }, { signal }),
  });

export function useSafety() {
  const { api } = useServices();
  return useQuery(safetyQuery(api));
}

export function useCosts(period: string) {
  const { api } = useServices();
  return useQuery(costsQuery(api, period));
}

export function useTiers(period: string) {
  const { api } = useServices();
  return useQuery(tiersQuery(api, period));
}

export function useSetPolicy() {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  return useMutation({
    mutationFn: (policy: SafetyPolicy) => api.updateSafetyPolicy(policy),
    onSuccess: (page: SafetyScansPage) => {
      client.setQueryData(SAFETY_KEY, page);
    },
    onError: toast(t('governance.safety.policyFailed')),
  });
}

export const aiPolicyQuery = (api: ApiClient) =>
  queryOptions({ queryKey: AI_POLICY_KEY, queryFn: ({ signal }) => api.getAiPolicy({ signal }) });
export const orgBlocksQuery = (api: ApiClient) =>
  queryOptions({ queryKey: ORG_BLOCKS_KEY, queryFn: ({ signal }) => api.getOrgBlocks({ signal }) });

export function useAiPolicy() {
  const { api } = useServices();
  return useQuery(aiPolicyQuery(api));
}

export function useOrgBlocks() {
  const { api } = useServices();
  return useQuery(orgBlocksQuery(api));
}

/** Saves the AI policy (A4b.1); a refusal is shown by the form itself (inline), not only as a toast. */
export function useSetAiPolicy() {
  const { api } = useServices();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (policy: AiPolicy) => api.updateAiPolicy(policy),
    onSuccess: (view: AiPolicyView) => {
      client.setQueryData(AI_POLICY_KEY, view);
    },
  });
}

/** Replaces the organisation's blocks (A4b.4); a refusal is shown by the form itself. */
export function useSetOrgBlocks() {
  const { api } = useServices();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (blocks: readonly GovernanceBlockInput[]) => api.updateOrgBlocks({ blocks }),
    onSuccess: (list: GovernanceBlockList) => {
      client.setQueryData(ORG_BLOCKS_KEY, list);
    },
  });
}

export const webSearchQuery = (api: ApiClient) =>
  queryOptions({ queryKey: WEB_SEARCH_KEY, queryFn: ({ signal }) => api.getWebSearchSetting({ signal }) });

export function useWebSearchSetting() {
  const { api } = useServices();
  return useQuery(webSearchQuery(api));
}

/** Saves the web search provider; a refusal is shown by the form itself (inline). */
export function useSetWebSearch() {
  const { api } = useServices();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request: UpdateWebSearchSettingRequest) => api.updateWebSearchSetting(request),
    onSuccess: (view: WebSearchSettingView) => {
      client.setQueryData(WEB_SEARCH_KEY, view);
    },
  });
}

/** One real search through the provider in force. */
export function useTestWebSearch() {
  const { api } = useServices();
  return useMutation({ mutationFn: () => api.testWebSearchSetting() });
}

/** `YYYY-MM` (UTC) of now and the eleven months before it, newest first: the period picker's choices. */
export function recentPeriods(now: Date, count = 12): readonly string[] {
  return Array.from({ length: count }, (_, back) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7),
  );
}

const month = new Intl.DateTimeFormat(LOCALE, { month: 'long', year: 'numeric', timeZone: 'UTC' });
/** `YYYY-MM` as the month's name in the catalog's locale ("September 2026"). */
export const monthName = (period: string): string => month.format(new Date(`${period}-01T00:00:00Z`));

const usd = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'USD', maximumFractionDigits: 4 });
/** Dollars as the reports carry them (may be fractions of a cent). */
export const formatUsd = (amount: number): string => usd.format(amount);
