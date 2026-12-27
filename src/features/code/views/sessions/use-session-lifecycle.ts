/**
 * What Archive, the Trash and Clear share on the client (server/features/sessions/lifecycle.ts, clear.ts): the cache
 * key of the Archived and Trash lists, refreshing every list that shows sessions after one moved, and where the
 * "cleared" divider goes in a transcript.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { CodeSession, CodeShelf, Message } from '../../../../api/contract/index.ts';
import { CHATS_QUERY_KEY, CODE_QUERY_KEY, PINNED_SESSIONS_QUERY_KEY } from '../../queries.ts';
import { CHAT_STRIP_QUERY_KEY } from '../chat-strip/use-chat-strip.ts';
import { PINS_QUERY_KEY } from '../project-groups/queries.ts';
import { sessionsKey } from './session-keys.ts';

/** The cache key of the Archived list or the Trash (`listCodeShelf`); without `shelf`: both. */
export const shelfKey = (shelf?: CodeShelf): readonly unknown[] =>
  shelf === undefined ? [...CODE_QUERY_KEY, 'shelf'] : [...CODE_QUERY_KEY, 'shelf', shelf];

/** After a session was archived, deleted, restored or purged: every list that shows sessions reads again. */
export function useShelfRefresh(): (projectId?: string) => void {
  const client = useQueryClient();
  return useCallback(
    (projectId?: string) => {
      for (const queryKey of [PINS_QUERY_KEY, PINNED_SESSIONS_QUERY_KEY, CHATS_QUERY_KEY, CHAT_STRIP_QUERY_KEY])
        void client.invalidateQueries({ queryKey });
      void client.invalidateQueries({ queryKey: shelfKey() });
      if (projectId !== undefined) void client.invalidateQueries({ queryKey: sessionsKey(projectId) });
    },
    [client],
  );
}

/**
 * Where the "cleared, view earlier" divider goes (`/clear`): the index of the first message created at or after the
 * session's `clearedAt`; null when it was never cleared or nothing came before the clear (no divider then). The
 * messages before it are the cleared ones: kept, shown folded behind the divider.
 */
export function clearedSplit(
  session: Pick<CodeSession, 'clearedAt'> | null,
  messages: readonly Message[],
): number | null {
  const at = session?.clearedAt ?? null;
  if (at === null) return null;
  const index = messages.findIndex((message) => message.createdAt > at);
  const split = index < 0 ? messages.length : index;
  return split === 0 ? null : split;
}
