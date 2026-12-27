/**
 * The check budget's server state (A2b.16): the project's budget (GET …/check-budget), a session's task plans (the
 * crew card's "why"), and the two writes, whose answer (the budget as it is now) replaces the cached one at once. A
 * failure shows the standard toast.
 */
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CheckBudgetQuery,
  CheckKind,
  DecideCheckSuggestionRequest,
  SetCheckBudgetLevelRequest,
} from '../../../../api/contract/index.ts';
import type { ApiClient } from '../../../../api/index.ts';
import { useMutationErrorToast } from '../../../../app/mutation-toast.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';

/** The budget as a session's or a workflow's task sees it (the most specific level wins), or the project's. */
export const checkBudgetKey = (projectId: string, at: CheckBudgetQuery = {}) =>
  [...CODE_QUERY_KEY, 'check-budget', projectId, at.sessionId ?? '', at.workflowId ?? ''] as const;
export const checkPlansKey = (projectId: string, sessionId: string) =>
  [...CODE_QUERY_KEY, 'check-budget', projectId, 'plans', sessionId] as const;

export function checkBudgetQuery(api: ApiClient, projectId: string, at: CheckBudgetQuery = {}) {
  return queryOptions({
    queryKey: checkBudgetKey(projectId, at),
    queryFn: ({ signal }) => api.getCheckBudget(projectId, at, { signal }),
  });
}

export function useCheckBudget(projectId: string, at: CheckBudgetQuery = {}) {
  const { api } = useServices();
  return useQuery(checkBudgetQuery(api, projectId, at));
}

export function useCheckPlans(projectId: string, sessionId: string | null) {
  const { api } = useServices();
  return useQuery({
    queryKey: checkPlansKey(projectId, sessionId ?? ''),
    queryFn: ({ signal }) => api.listCheckPlans(projectId, { sessionId: sessionId ?? '' }, { signal }),
    enabled: sessionId !== null,
    refetchInterval: 15_000,
  });
}

export function useSetCheckBudgetLevel(projectId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  return useMutation({
    mutationFn: (body: SetCheckBudgetLevelRequest) => api.setCheckBudgetLevel(projectId, body),
    onSuccess: (view, body) => {
      // The answer is the budget as the level's own scope sees it; every other scope reads it again.
      const at: CheckBudgetQuery =
        body.scope === 'session'
          ? { sessionId: body.scopeId ?? '' }
          : body.scope === 'workflow'
            ? { workflowId: body.scopeId ?? '' }
            : {};
      client.setQueryData(checkBudgetKey(projectId, at), view);
      void client.invalidateQueries({ queryKey: [...CODE_QUERY_KEY, 'check-budget', projectId], exact: false });
    },
    onError: toast(t('checkBudget.saveFailed')),
  });
}

export function useDecideCheckSuggestion(projectId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  return useMutation({
    mutationFn: ({ kind, body }: { readonly kind: CheckKind; readonly body: DecideCheckSuggestionRequest }) =>
      api.decideCheckSuggestion(projectId, kind, body),
    onSuccess: (view) => {
      client.setQueryData(checkBudgetKey(projectId), view);
    },
    onError: toast(t('checkBudget.suggestions.failed')),
  });
}
