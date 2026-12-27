/**
 * The Chat tab on sessions (one chat, step 15; 2026-12-02): with the one chat's surface (src/app/session-chat),
 * the tab's assistant chats are the person's projectless chats (agent sessions), drawn by that surface. The list keeps
 * its rows, groups and actions: each chat comes as a conversation summary marked as a session's.
 *
 * Between a deploy and the import of the old conversations (server/scripts/chat-import.ts) both kinds are listed: a
 * conversation not imported yet stays on the chat store (its row says it has not moved yet: ./ChatNotMoved.tsx) and
 * its session is left out, so nothing shows twice; an imported one is its session. Messenger conversations stay on the
 * chat store. Without the Code tab (`CHATS_ON_SESSIONS` false) the Chat tab has messages only (step 17, D4).
 */
import { queryOptions } from '@tanstack/react-query';
import type { ApiClient } from '../../../api/index.ts';
import type { CodeSession, ConversationSummary } from '../../../api/contract/index.ts';
import { PROJECTLESS_CHATS_QUERY_KEY } from '../../../app/code/projects.ts';
import { SESSION_CHAT } from '../../../app/session-chat/offer.ts';

/** The Chat tab's assistant chats are sessions (a surface draws them); false: the chat store's, as before. */
export const CHATS_ON_SESSIONS = SESSION_CHAT !== null;

/** A chat in the list that is a session (its row opens the surface; its actions are the session's). */
export interface SessionChatSummary extends ConversationSummary {
  readonly onSession: true;
}

export const isSessionChat = (summary: object): summary is SessionChatSummary =>
  'onSession' in summary && summary.onSession === true;

/** A session as the list's row; an untitled one takes `untitled` (the person's own words otherwise). */
export const sessionSummary = (session: CodeSession, untitled: string): SessionChatSummary => ({
  id: session.id,
  kind: 'assistant',
  title: session.title.trim() === '' ? untitled : session.title,
  preview: '',
  updatedAt: session.updatedAt,
  messageCount: session.messageCount,
  participants: [],
  unreadCount: 0,
  pinned: (session.pinnedAt ?? null) !== null,
  lastReadMessageId: null,
  onSession: true,
});

/** The person's projectless chats, under the key the Code tab's Chats list refreshes too. */
export function sessionChatsQueryOptions(api: ApiClient) {
  return queryOptions({
    queryKey: PROJECTLESS_CHATS_QUERY_KEY,
    queryFn: ({ signal }) => api.listProjectlessChats({ signal }),
    retry: false,
  });
}

/**
 * The list's chats: every session (a draft nobody wrote in yet only while it is open; on a search, those whose title
 * holds the words) and the chat store's conversations not brought into a session yet, whose sessions are left out;
 * newest first. `conversations` is the chat store's page as the list shows it (a search's other kinds included).
 */
export function mergeChats(
  sessions: readonly SessionChatSummary[],
  conversations: readonly ConversationSummary[],
  { words, activeId }: { readonly words: string; readonly activeId: string | null },
): ConversationSummary[] {
  const pending = conversations.filter((one) => one.session?.imported !== true);
  const behind = new Set(pending.flatMap((one) => (one.session === undefined ? [] : [one.session.id])));
  const needle = words.trim().toLocaleLowerCase();
  const chats = sessions.filter(
    (one) =>
      !behind.has(one.id) &&
      (needle === '' ? one.messageCount > 0 || one.id === activeId : one.title.toLocaleLowerCase().includes(needle)),
  );
  return [...chats, ...pending].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
