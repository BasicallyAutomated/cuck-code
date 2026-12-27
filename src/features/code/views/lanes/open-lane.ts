/**
 *, the chat's options-menu row (2026-11-30: a lane only when the person asks for one). A
 * chat works in the project's folder; switched on, it gets a lane of its own from its next message
 * (`openCodeSessionLane`), which keeps up with the project's branch and merges itself back. While it has one the row
 * stays on and says where the ways out are (the lane's card: Merge back, Discard). Nothing without the server's git.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ComposerMenuItem } from '@cuckcode/chat-ui';
import { useToast } from '@cuckcode/ui';
import { MAX_PAGE_LIMIT } from '../../../../api/contract/index.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useWorkspace } from '../../state/workspace.ts';
import { laneOfSession, laneOpen, useLanesKey } from './merge-model.ts';

/** The row for `sessionId` (none: no session, or no git on a server here). */
export function useOwnLaneRow(sessionId: string | null, running: boolean): readonly ComposerMenuItem[] {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const { project, backend, switches } = useWorkspace();
  const client = useQueryClient();
  const key = useLanesKey();
  const offered = backend.kind === 'server' && switches.git && sessionId !== null;
  const lanes = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.listCodeLanes(project.id, { limit: MAX_PAGE_LIMIT }, { signal }),
    enabled: offered,
  });
  const open = useMutation({
    mutationFn: (id: string) => api.openCodeSessionLane(project.id, id),
    onSuccess: async () => {
      toast.show({ title: t('code.lanes.merge.open.done'), tone: 'success' });
      await client.invalidateQueries({ queryKey: key });
    },
    onError: (error) => {
      toast.show({
        title: t('code.lanes.merge.open.refused', { reason: toApiErrorBody(error).message }),
        tone: 'danger',
      });
    },
  });
  if (!offered) return [];
  const newest = lanes.data === undefined ? null : laneOfSession(lanes.data.data, sessionId);
  const inLane = newest !== null && laneOpen(newest);
  const reason = inLane
    ? { disabledReason: t('code.lanes.merge.open.inLane') }
    : running
      ? { disabledReason: t('code.lanes.merge.open.whileRunning') }
      : {};
  return [
    {
      kind: 'switch',
      id: 'own-lane',
      label: t('code.lanes.merge.open.action'),
      description: t('code.lanes.merge.open.description'),
      checked: inLane || open.isPending,
      onChange: (checked: boolean) => {
        if (checked && !inLane) open.mutate(sessionId);
      },
      ...reason,
    },
  ];
}
