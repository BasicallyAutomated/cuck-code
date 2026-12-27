/**
 * The session's plan and the person's actions on it, shared by the Plan panel (./PlanReview.tsx), the plan's card
 * (./PlanCard.tsx) and the approval bar above the composer (./PlanApprovalBar.tsx, which says when a plan waits
 * for approval: ./plan-close.ts › planBarOf): one query key, so approving or closing in one updates all.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CodePlan, CodePlanAction, CodeSessionPlan } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import type { AgentController } from '../../state/agent.ts';
import { selectMessageCount, selectSessionId, useAgentSelector, useWorkspace } from '../../state/workspace.ts';

export interface PlanReviewState {
  readonly plan: CodePlan | null;
  /** The plan could not be loaded (null: it was, or it is loading): said where it would be approved, never hidden. */
  readonly loadError: unknown;
  readonly reload: () => void;
  readonly act: (action: CodePlanAction) => void;
  /** The same, awaited: what the server answered, or its refusal (a close says either in a toast). */
  readonly actAsync: (action: CodePlanAction) => Promise<CodeSessionPlan>;
  readonly busy: boolean;
  readonly error: unknown;
}

export function usePlanReview(): PlanReviewState {
  const { api } = useServices();
  const { agent, keys } = useWorkspace();
  const sessionId = useAgentSelector(agent, selectSessionId);
  const messageCount = useAgentSelector(agent, selectMessageCount);
  const client = useQueryClient();
  const key = [...keys.root, 'plan', sessionId, messageCount] as const;
  const query = useQuery({
    queryKey: key,
    enabled: sessionId !== null,
    queryFn: ({ signal }) => api.getCodeSessionPlan(sessionId ?? '', { signal }),
  });
  const mutation = useMutation({
    // The chat the plan belongs to is the one open when the person acted (the options as of `mutate`): its answer
    // lands on that chat's plan and mode, never on a chat the person switched to before the server answered.
    mutationFn: async (action: CodePlanAction) => {
      const planSession = sessionId ?? '';
      const planKey = key;
      const answer = await api.actOnCodeSessionPlan(planSession, action);
      client.setQueryData(planKey, answer);
      followPlanMode(agent, planSession, answer);
      return answer;
    },
  });
  return {
    plan: query.data?.plan ?? null,
    loadError: query.data === undefined ? query.error : null,
    reload: () => {
      void query.refetch();
    },
    act: (action) => {
      mutation.mutate(action);
    },
    actAsync: (action) => mutation.mutateAsync(action),
    busy: mutation.isPending,
    error: mutation.error,
  };
}

/**
 * Approving moved the plan's chat out of Plan mode (the server already switched it): the picker and a client-hosted
 * tool host follow while that chat is the open one. A chat opened since keeps its own mode (backlog
 * permission-mode-leaks-between-chats); the plan's chat shows its new mode when it is opened again.
 */
export function followPlanMode(
  agent: Pick<AgentController, 'state' | 'setMode'>,
  planSession: string,
  answer: CodeSessionPlan,
): void {
  if (answer.permissionMode === undefined || agent.state().session?.id !== planSession) return;
  void agent.setMode(answer.permissionMode);
}
