/**
 * The room panel's server state (A2.41): one query over GET …/room for the open project and the chosen room, and the
 * post, release and lead controls as mutations. Agents post between a person's looks, so the room is read every 15 s
 * while the panel is shown and at once whenever it is shown again; every change refetches it. A failure shows the standard toast.
 */
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { RoomPostRequest, RoomScope } from '../../../../api/contract/index.ts';
import type { ApiClient } from '../../../../api/index.ts';
import { useMutationErrorToast } from '../../../../app/mutation-toast.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';

export const roomKey = (projectId: string, scope: RoomScope) => [...CODE_QUERY_KEY, 'room', projectId, scope] as const;

/** Read again every 15 s while its panel is shown (a hidden panel is paused, so it reads nothing). */
export const ROOM_REFRESH_MS = 15_000;

export function roomQuery(api: ApiClient, projectId: string, scope: RoomScope) {
  return queryOptions({
    queryKey: roomKey(projectId, scope),
    queryFn: ({ signal }) => api.getCodeRoom(projectId, { scope }, { signal }),
    refetchInterval: ROOM_REFRESH_MS,
    refetchOnMount: 'always',
  });
}

export function useRoom(projectId: string, scope: RoomScope) {
  const { api } = useServices();
  return useQuery(roomQuery(api, projectId, scope));
}

export function useRoomControls(projectId: string, scope: RoomScope) {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  const refetch = () => client.invalidateQueries({ queryKey: roomKey(projectId, scope) });
  return {
    post: useMutation({
      mutationFn: (body: RoomPostRequest) => api.postToCodeRoom(projectId, body),
      onSuccess: refetch,
      onError: toast(t('room.composer.failed')),
    }),
    release: useMutation({
      mutationFn: (claimId: string) => api.releaseCodeRoomClaim(projectId, claimId, { scope }),
      onSuccess: refetch,
      onError: toast(t('room.holding.failed')),
    }),
    lead: useMutation({
      mutationFn: (sessionId: string | null) => api.setCodeRoomLead(projectId, { scope, sessionId }),
      onSuccess: refetch,
      onError: toast(t('room.lead.failed')),
    }),
  };
}
