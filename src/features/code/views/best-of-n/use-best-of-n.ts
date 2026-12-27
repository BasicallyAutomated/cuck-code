/**
 * Best-of-N's server state (A5.9): the open project's runs (GET …/best-of-n, polled while an attempt works) and a pick,
 * whose answer (the run as it is now) replaces the cached one at once. A failure shows the standard toast.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BestOfNRunCard, BestOfNRunList } from '../../../../api/contract/index.ts';
import { useMutationErrorToast } from '../../../../app/mutation-toast.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';

export const bestOfNKey = (projectId: string) => [...CODE_QUERY_KEY, 'best-of-n', projectId] as const;

const live = (list: BestOfNRunList | undefined): boolean => list?.data.some((run) => run.status === 'running') === true;

export function useBestOfNRuns(projectId: string) {
  const { api } = useServices();
  return useQuery({
    queryKey: bestOfNKey(projectId),
    queryFn: ({ signal }) => api.listBestOfNRuns(projectId, { signal }),
    refetchInterval: (query) => (live(query.state.data) ? 5_000 : false),
  });
}

export function usePickBestOfNAttempt(projectId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  return useMutation({
    mutationFn: ({ runId, attemptId }: { readonly runId: string; readonly attemptId: string }) =>
      api.pickBestOfNAttempt(projectId, runId, { attemptId }),
    onSuccess: (run: BestOfNRunCard) => {
      client.setQueryData<BestOfNRunList>(bestOfNKey(projectId), (list) =>
        list === undefined ? list : { data: list.data.map((one) => (one.id === run.id ? run : one)) },
      );
    },
    onError: toast(t('bestOfN.pickFailed')),
  });
}
