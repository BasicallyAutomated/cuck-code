/**
 * TanStack Query definitions of messenger mode, under the chat's key root: the messenger sections of the list, a
 * conversation's participants, a thread's replies.
 */
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import type { ApiClient } from '../../../api/index.ts';
import {
  MAX_PAGE_LIMIT,
  type ConversationSummary,
  type Cursor,
  type CursorPage,
  type Id,
} from '../../../api/contract/index.ts';

export const messengerKeys = {
  /**
   * The direct, group and channel conversations. Not under `chatKeys.conversations()`: an assistant reply refreshes
   * that list, and the messenger sections have realtime for their changes.
   */
  conversations: () => ['chat', 'messenger-conversations'] as const,
  participants: (conversationId: Id) => ['chat', 'participants', conversationId] as const,
  thread: (conversationId: Id, rootId: Id) => ['chat', 'thread', conversationId, rootId] as const,
};

/**
 * The messenger sections: every direct, group and channel conversation, newest first. One page of the server's
 * maximum covers what a sidebar shows; more load at the list's end like the assistant ones.
 */
export function messengerConversationsQueryOptions(api: ApiClient) {
  return infiniteQueryOptions({
    queryKey: messengerKeys.conversations(),
    queryFn: ({ pageParam, signal }) =>
      api.listConversations(
        { limit: MAX_PAGE_LIMIT, kind: 'messenger', ...(pageParam === null ? {} : { before: pageParam }) },
        { signal },
      ),
    initialPageParam: null as Cursor | null,
    getNextPageParam: (last: CursorPage<ConversationSummary>): Cursor | null => last.prevCursor,
    structuralSharing: false,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

/** Everyone in a conversation (a channel's may be long: the first page of the server's maximum). */
export function participantsQueryOptions(api: ApiClient, conversationId: Id) {
  return queryOptions({
    queryKey: messengerKeys.participants(conversationId),
    queryFn: ({ signal }) => api.listParticipants(conversationId, { limit: MAX_PAGE_LIMIT }, { signal }),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
}

/** A thread's replies, ascending (the newest page of the server's maximum). */
export function threadQueryOptions(api: ApiClient, conversationId: Id, rootId: Id) {
  return queryOptions({
    queryKey: messengerKeys.thread(conversationId, rootId),
    queryFn: ({ signal }) => api.listThreadReplies(conversationId, rootId, { limit: MAX_PAGE_LIMIT }, { signal }),
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    retry: false,
  });
}
