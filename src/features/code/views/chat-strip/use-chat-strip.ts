/**
 * The chat strip's server state (./CodeChatStrip.tsx; the server: server/features/sessions/chat-strip.ts):
 *  - one query for the row (`CHAT_STRIP_LIMIT` chats) and, while "All chats" is open, the paged rest under the same
 *    key prefix, so one refresh covers both;
 *  - live by realtime only, never a poll: the server's `resource.changed` for `CODE_CHATS_RESOURCE` (a chat started,
 *    ended, began waiting on the person, was seen on another device), a resync, or the connection coming back, each
 *    refetching at most once per `REFRESH_MS` (a burst of hints is one read);
 *  - seen: pressing a chat with news clears its dot at once in every cached page, then tells the server; the chat
 *    open now is marked seen when it opens and whenever news lands in it while it is open (the person is looking).
 */
import { infiniteQueryOptions, queryOptions, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { CODE_CHATS_RESOURCE, type ListCodeChatStripResult } from '../../../../api/contract/index.ts';
import type { ApiClient } from '../../../../api/index.ts';
import { useServices } from '../../../../app/services.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';

/** How many chats the row holds; "All chats" reaches the rest. */
export const CHAT_STRIP_LIMIT = 20;
/** A page of "All chats". */
export const CHAT_STRIP_PAGE = 50;
/** At most one refetch per this long, however many hints arrive. */
export const REFRESH_MS = 1_000;

export const CHAT_STRIP_QUERY_KEY = [...CODE_QUERY_KEY, 'chat-strip'] as const;
const ALL_KEY = [...CHAT_STRIP_QUERY_KEY, 'all'] as const;

export function chatStripQuery(api: ApiClient) {
  return queryOptions({
    queryKey: CHAT_STRIP_QUERY_KEY,
    queryFn: ({ signal }) => api.listCodeChatStrip({ limit: CHAT_STRIP_LIMIT }, { signal }),
  });
}

export function allChatsQuery(api: ApiClient) {
  return infiniteQueryOptions({
    queryKey: ALL_KEY,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      api.listCodeChatStrip(
        pageParam === null ? { limit: CHAT_STRIP_PAGE } : { limit: CHAT_STRIP_PAGE, before: pageParam },
        { signal },
      ),
    getNextPageParam: (page: ListCodeChatStripResult) => page.nextCursor,
  });
}

/** Refetches the strip on its realtime hint, a resync, or the connection coming back (throttled). */
export function useChatStripLive(): void {
  const { api } = useServices();
  const client = useQueryClient();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let wasOpen = true;
    const refresh = (): void => {
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        void client.invalidateQueries({ queryKey: CHAT_STRIP_QUERY_KEY });
      }, REFRESH_MS);
    };
    const off = api.subscribe((event) => {
      if (event.type === 'resource.changed' && event.resource === CODE_CHATS_RESOURCE) refresh();
      else if (event.type === 'realtime.resync') refresh();
      else if (event.type === 'realtime.status') {
        // Hints sent while the connection was down are gone: read the strip again once it is back.
        if (event.status === 'open' && !wasOpen) refresh();
        wasOpen = event.status === 'open';
      }
    });
    return () => {
      off();
      if (timer !== null) clearTimeout(timer);
    };
  }, [api, client]);
}

const withoutDot = (page: ListCodeChatStripResult, sessionId: string): ListCodeChatStripResult =>
  page.chats.some((chat) => chat.sessionId === sessionId && chat.unseen)
    ? { ...page, chats: page.chats.map((chat) => (chat.sessionId === sessionId ? { ...chat, unseen: false } : chat)) }
    : page;

/** Marks a session seen: its dot clears in every cached page now, then the server is told (a refusal re-reads). */
export function useMarkSeen(): (sessionId: string) => void {
  const { api } = useServices();
  const client = useQueryClient();
  return useCallback(
    (sessionId: string) => {
      client.setQueryData<ListCodeChatStripResult>(CHAT_STRIP_QUERY_KEY, (page) =>
        page === undefined ? page : withoutDot(page, sessionId),
      );
      client.setQueryData<InfiniteData<ListCodeChatStripResult, string | null>>(ALL_KEY, (data) =>
        data === undefined ? data : { ...data, pages: data.pages.map((page) => withoutDot(page, sessionId)) },
      );
      api.markCodeSessionSeen(sessionId).catch(() => {
        void client.invalidateQueries({ queryKey: CHAT_STRIP_QUERY_KEY });
      });
    },
    [api, client],
  );
}

/**
 * The chat open now is seen: when it opens, and again whenever the strip shows news in it (a reply that ended while
 * the person looked at it). Once per open and once per piece of news.
 */
export function useSeenWhileOpen(
  openId: string | null,
  strip: ListCodeChatStripResult | undefined,
  markSeen: (sessionId: string) => void,
): void {
  const opened = useRef<string | null>(null);
  const answered = useRef<string | null>(null);
  const news = strip?.chats.find((chat) => chat.sessionId === openId && chat.unseen);
  const newsKey = news === undefined ? null : `${news.sessionId}@${news.activityAt}`;
  useEffect(() => {
    if (openId === null) {
      opened.current = null;
      return;
    }
    if (opened.current !== openId) {
      opened.current = openId;
      answered.current = newsKey;
      markSeen(openId);
    } else if (newsKey !== null && answered.current !== newsKey) {
      answered.current = newsKey;
      markSeen(openId);
    }
  }, [openId, newsKey, markSeen]);
}
