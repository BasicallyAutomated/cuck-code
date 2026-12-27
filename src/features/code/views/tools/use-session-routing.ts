/**
 * The composer's routing rows (main-turn Auto, A2.39): the open session's routing mode as a switch of the agent's
 * options menu (./AgentOptions.tsx; `setRoutingMode` at `session` scope, so it wins over the project's), and a link to
 * edit the organisation's ladder (Lab › Models). While routing is on, a message with no model picked runs on the entry
 * the router picks (Auto, the default); off, it runs on the app's default model unless the person picks Auto. A
 * refused switch puts the row back and says why in a toast. No session: no rows, and routing reads as on (the default).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import type { ComposerMenuItem } from '@cuckcode/chat-ui';
import { useToast } from '@cuckcode/ui';
import { WORKBENCH } from '../../../../../config/workbench.ts';
import type { RoutingModeView } from '../../../../api/contract/index.ts';
import type { ApiClient } from '../../../../api/index.ts';
import { paths } from '../../../../app/route-paths.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';

export const sessionRoutingKey = (sessionId: string) => [...CODE_QUERY_KEY, 'routing-mode', sessionId] as const;

export interface SessionRouting {
  /** Whether a message with no model picked is routed (the session's mode, else its project's, else on). */
  readonly on: boolean;
  /** The switch and the ladder link (none without a session). */
  readonly rows: readonly ComposerMenuItem[];
}

export function useSessionRouting(
  api: Pick<ApiClient, 'getRoutingMode' | 'setRoutingMode'>,
  session: { readonly id: string; readonly projectId: string } | null,
  running: boolean,
): SessionRouting {
  const t = useCopy();
  const toast = useToast();
  const client = useQueryClient();
  const navigate = useNavigate();
  const sessionId = session?.id ?? '';
  const mode = useQuery({
    queryKey: sessionRoutingKey(sessionId),
    queryFn: ({ signal }) => api.getRoutingMode({ projectId: session?.projectId ?? '', sessionId }, { signal }),
    enabled: session !== null,
    retry: false,
  });
  const change = useMutation({
    mutationFn: (on: boolean) => api.setRoutingMode({ scope: 'session', id: sessionId, mode: on ? 'on' : 'off' }),
    onSuccess: (view: RoutingModeView) => {
      client.setQueryData(sessionRoutingKey(sessionId), view);
    },
    onError: (error) => {
      toast.show({
        title: t('code.agent.options.routingFailed', { reason: toApiErrorBody(error).message }),
        tone: 'danger',
      });
    },
  });
  const on = change.isPending ? change.variables : mode.data?.effective !== 'off';
  if (session === null || mode.data === undefined) return { on, rows: [] };
  const ladder: readonly ComposerMenuItem[] =
    WORKBENCH.models === 'off'
      ? []
      : [
          {
            kind: 'action',
            id: 'routing-ladder',
            icon: 'routeLab',
            label: t('code.agent.options.editLadder'),
            onSelect: () => {
              void navigate(paths.route('models'));
            },
          },
        ];
  return {
    on,
    rows: [
      {
        kind: 'switch',
        id: 'routing',
        label: t('code.agent.options.routing'),
        description: t('code.agent.options.routingDescription'),
        checked: on,
        onChange: (checked) => {
          change.mutate(checked);
        },
        // Changed mid-reply, it routes from the next reply (the running one was already placed).
        ...(running ? { description: t('code.agent.options.afterTurn') } : {}),
      },
      ...ladder,
    ],
  };
}
