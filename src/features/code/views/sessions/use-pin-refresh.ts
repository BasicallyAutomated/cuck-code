/**
 * After a session's pin or unpin: the lists that order by it (the project's sessions, the Chats list) and the Pinned
 * section (every pin, ../project-groups/queries.ts, and the older sessions-only list) read again, so every list on
 * screen agrees.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { CHATS_QUERY_KEY, PINNED_SESSIONS_QUERY_KEY } from '../../queries.ts';
import { PINS_QUERY_KEY } from '../project-groups/queries.ts';
import { sessionsKey } from './session-keys.ts';

export function usePinRefresh(): (projectId: string) => void {
  const client = useQueryClient();
  return useCallback(
    (projectId: string) => {
      void client.invalidateQueries({ queryKey: PINS_QUERY_KEY });
      void client.invalidateQueries({ queryKey: PINNED_SESSIONS_QUERY_KEY });
      void client.invalidateQueries({ queryKey: sessionsKey(projectId) });
      void client.invalidateQueries({ queryKey: CHATS_QUERY_KEY });
    },
    [client],
  );
}
