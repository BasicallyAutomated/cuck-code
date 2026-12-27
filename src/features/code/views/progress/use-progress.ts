/**
 * The progress board's server state (A2b.18): one query over GET …/progress for the open project and chosen plan,
 * refreshed while the panel is open, and the answer as a mutation whose reply (the board as it is now) replaces the
 * cached one at once. A failure shows the standard toast.
 */
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AnswerProgressQuestionRequest } from '../../../../api/contract/index.ts';
import type { ApiClient } from '../../../../api/index.ts';
import { useMutationErrorToast } from '../../../../app/mutation-toast.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';

export const progressKey = (projectId: string, plan: string | null) =>
  [...CODE_QUERY_KEY, 'progress', projectId, plan ?? ''] as const;

/** Lanes go quiet and answers arrive under the page: read it every 15 s while it is open. */
export const PROGRESS_REFRESH_MS = 15_000;

export function progressQuery(api: ApiClient, projectId: string, plan: string | null) {
  return queryOptions({
    queryKey: progressKey(projectId, plan),
    queryFn: ({ signal }) => api.getCodeProgress(projectId, plan === null ? {} : { plan }, { signal }),
    refetchInterval: PROGRESS_REFRESH_MS,
  });
}

export function useProgress(projectId: string, plan: string | null) {
  const { api } = useServices();
  return useQuery(progressQuery(api, projectId, plan));
}

export function useAnswerProgressQuestion(projectId: string, plan: string | null) {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  return useMutation({
    mutationFn: (body: AnswerProgressQuestionRequest) => api.answerCodeProgressQuestion(projectId, body),
    onSuccess: (view) => {
      client.setQueryData(progressKey(projectId, plan), view);
    },
    onSettled: () => client.invalidateQueries({ queryKey: [...CODE_QUERY_KEY, 'progress', projectId] }),
    onError: toast(t('progress.questions.failed')),
  });
}
