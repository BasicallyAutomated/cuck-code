/**
 * TanStack Query definitions for chat: query keys, the conversation list, a conversation record, and a
 * conversation's message history.
 *
 * History (`messagesQueryOptions`) is an infinite query in chronological page order: the first page fetched
 * is the newest "last screenful", and older history is PREPENDED with `fetchPreviousPage`. Both page params
 * are real cursors (older = `before`, newer = `after`), so a refetch replays the same window and ends at the
 * newest messages. `structuralSharing: false` keeps every loaded page and message object identical across a
 * prepend (TanStack's default deep-compares the whole cache on every write: O(all loaded messages) per page);
 * `staleTime: Infinity`, no refetch on focus/reconnect/mount and no `maxPages`: history never reloads behind
 * the user's back and never drops what they scrolled through. No automatic retry: a failed page shows an
 * inline Retry (PageEdge) and waits for the user.
 *
 * The conversation list is newest-first (TanStack "next" = older, like the collection pages), so a refetch
 * starts from the newest conversations.
 */
import { infiniteQueryOptions, queryOptions, type InfiniteData, type QueryKey } from '@tanstack/react-query';
import type { ApiClient } from '../../../api/index.ts';
import { lastScreenfulLimit, OLDER_PAGE_LIMIT, windowViewportHeight } from './paging.ts';
import type {
  Conversation,
  ConversationKindFilter,
  ConversationSummary,
  Cursor,
  CursorPage,
  Message,
  PageQuery,
} from '../../../api/contract/index.ts';

export { lastScreenfulLimit, OLDER_PAGE_LIMIT, OVERSCAN_ITEMS, windowViewportHeight } from './paging.ts';

const ROOT = 'chat';

export const chatKeys = {
  all: [ROOT] as const,
  conversations: () => [ROOT, 'conversations'] as const,
  /** The list filtered by search words (under `conversations`, so refreshing the list refreshes these too). */
  conversationSearch: (q: string) => [ROOT, 'conversations', 'search', q] as const,
  models: () => [ROOT, 'models'] as const,
  conversation: (conversationId: string) => [ROOT, 'conversation', conversationId] as const,
  messages: (conversationId: string) => [ROOT, 'messages', conversationId] as const,
};

/** The conversation id of a `chatKeys.messages` key, or undefined for any other key. */
export function messagesKeyConversation(queryKey: QueryKey): string | undefined {
  const [root, kind, id] = queryKey;
  return root === ROOT && kind === 'messages' && typeof id === 'string' ? id : undefined;
}

export type HistoryPageParam =
  { readonly before: Cursor; readonly limit: number } | { readonly after: Cursor; readonly limit: number } | null;

/** History query data (TanStack types the page params of the observer result as unknown). */
export type HistoryData = InfiniteData<CursorPage<Message>>;

function pageQuery(param: HistoryPageParam): PageQuery {
  if (param === null) return { limit: lastScreenfulLimit(windowViewportHeight()) };
  return 'before' in param ? { limit: param.limit, before: param.before } : { limit: param.limit, after: param.after };
}

export function messagesQueryOptions(api: ApiClient, conversationId: string) {
  return infiniteQueryOptions({
    queryKey: chatKeys.messages(conversationId),
    queryFn: ({ pageParam, signal }) => api.listMessages(conversationId, pageQuery(pageParam), { signal }),
    initialPageParam: null as HistoryPageParam,
    getPreviousPageParam: (first: CursorPage<Message>): HistoryPageParam | undefined =>
      first.prevCursor === null ? undefined : { before: first.prevCursor, limit: OLDER_PAGE_LIMIT },
    getNextPageParam: (last: CursorPage<Message>): HistoryPageParam | undefined =>
      last.nextCursor === null ? undefined : { after: last.nextCursor, limit: OLDER_PAGE_LIMIT },
    structuralSharing: false,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: false,
    retry: false,
  });
}

export function conversationQueryOptions(api: ApiClient, conversationId: string) {
  return queryOptions({
    queryKey: chatKeys.conversation(conversationId),
    queryFn: ({ signal }): Promise<Conversation> => api.getConversation(conversationId, { signal }),
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

/** Conversation list page size (the sidebar row is short; one page covers a tall window). */
export const CONVERSATION_PAGE_SIZE = 30;

/**
 * The conversation list; with `q` (CAPABILITIES.chat.search), only the conversations matching it; with `kind`, only
 * that kind (the assistant section when messenger mode lists the others on their own, or every list when it is off).
 */
export function conversationsQueryOptions(api: ApiClient, q = '', kind?: ConversationKindFilter) {
  const search = q.trim();
  return infiniteQueryOptions({
    queryKey: search === '' ? chatKeys.conversations() : chatKeys.conversationSearch(search),
    queryFn: ({ pageParam, signal }) =>
      api.listConversations(
        {
          limit: CONVERSATION_PAGE_SIZE,
          ...(pageParam === null ? {} : { before: pageParam }),
          ...(search === '' ? {} : { q: search }),
          ...(kind === undefined ? {} : { kind }),
        },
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

/** The models the picker offers (CAPABILITIES.chat.modelPicker): fetched once per session. */
export function modelsQueryOptions(api: ApiClient) {
  return queryOptions({
    queryKey: chatKeys.models(),
    queryFn: ({ signal }) => api.listModels({ signal }),
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    retry: false,
  });
}
