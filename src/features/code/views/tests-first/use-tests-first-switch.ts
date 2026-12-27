/**
 * The composer's Tests first switch (A5.10): a row of the agent's options menu (../tools/AgentOptions.tsx) that turns
 * tests-first mode on or off for the open session (`setCodeSessionTestsFirst`). Off while the agent works, like the
 * mode; absent with no session or when the server does not serve the mode. A refused switch puts the row back and says
 * why in a toast.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ComposerMenuSwitch } from '@cuckcode/chat-ui';
import { useToast } from '@cuckcode/ui';
import type { ApiClient } from '../../../../api/index.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';
import { testsFirstServed } from './served.ts';

export const testsFirstSwitchKey = (sessionId: string) => [...CODE_QUERY_KEY, 'tests-first-switch', sessionId] as const;

export function useTestsFirstSwitch(
  api: Pick<ApiClient, 'getCodeSessionTestsFirst' | 'setCodeSessionTestsFirst'>,
  sessionId: string | null,
  running: boolean,
): ComposerMenuSwitch | null {
  const t = useCopy();
  const toast = useToast();
  const client = useQueryClient();
  const served = testsFirstServed() && sessionId !== null;
  const mode = useQuery({
    queryKey: testsFirstSwitchKey(sessionId ?? ''),
    queryFn: ({ signal }) => api.getCodeSessionTestsFirst(sessionId ?? '', { signal }),
    enabled: served,
    retry: false,
  });
  const change = useMutation({
    mutationFn: (on: boolean) => api.setCodeSessionTestsFirst(sessionId ?? '', { on }),
    onSuccess: (answer) => {
      client.setQueryData(testsFirstSwitchKey(answer.sessionId), answer);
      void client.invalidateQueries({
        queryKey: [...CODE_QUERY_KEY, 'work-together', 'tests-first', answer.sessionId],
      });
    },
    onError: (error) => {
      toast.show({
        title: t('code.agent.options.testsFirstFailed', { reason: toApiErrorBody(error).message }),
        tone: 'danger',
      });
    },
  });
  if (!served || mode.data === undefined) return null;
  return {
    kind: 'switch',
    id: 'tests-first',
    label: t('code.agent.options.testsFirst'),
    description: t('code.agent.options.testsFirstDescription'),
    checked: change.isPending ? change.variables : mode.data.on,
    onChange: (checked) => {
      change.mutate(checked);
    },
    ...(running ? { disabledReason: t('code.agent.options.whileRunning') } : {}),
  };
}
