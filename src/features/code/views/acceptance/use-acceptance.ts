/**
 * The acceptance list's server state (round two, A5.46): one query over GET …/acceptance for the open project,
 * refreshed while the panel is open (the agent's runs and proposals arrive under it), and a person's answer to a
 * proposal as a mutation whose reply (the list as it is now) replaces the cached one. A failure shows the toast.
 */
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiClient } from '../../../../api/index.ts';
import { useMutationErrorToast } from '../../../../app/mutation-toast.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';

export const acceptanceKey = (projectId: string) => [...CODE_QUERY_KEY, 'acceptance', projectId] as const;

/** Runs and proposals arrive while the agent works: read it every 15 s while it is open. */
export const ACCEPTANCE_REFRESH_MS = 15_000;

export function acceptanceQuery(api: ApiClient, projectId: string) {
  return queryOptions({
    queryKey: acceptanceKey(projectId),
    queryFn: ({ signal }) => api.getCodeAcceptance(projectId, { signal }),
    refetchInterval: ACCEPTANCE_REFRESH_MS,
  });
}

export function useAcceptance(projectId: string) {
  const { api } = useServices();
  return useQuery(acceptanceQuery(api, projectId));
}

export function useAnswerAcceptanceProposal(projectId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  return useMutation({
    mutationFn: ({ proposalId, accept }: { readonly proposalId: string; readonly accept: boolean }) =>
      accept
        ? api.acceptCodeAcceptanceProposal(projectId, proposalId)
        : api.dropCodeAcceptanceProposal(projectId, proposalId),
    onSuccess: (view) => {
      client.setQueryData(acceptanceKey(projectId), view);
    },
    onError: toast(t('acceptance.proposals.failed')),
  });
}
