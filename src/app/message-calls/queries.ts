/**
 * A reply's AI calls (src/api/contract/message-calls.ts) through the query cache: a coding session's or projectless
 * chat's reply (`getCodeMessageCalls`) or an assistant chat's (`getMessageCalls`). While the reply runs the query
 * polls, so the line under it fills in as the router, the coder steps and the reviewer are called; a finished reply
 * is read once and kept.
 */
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import type { ApiClient } from '../../api/index.ts';
import type { MessageCalls } from '../../api/contract/index.ts';

export type MessageCallsSource =
  | { readonly kind: 'code'; readonly sessionId: string; readonly messageId: string }
  | { readonly kind: 'chat'; readonly conversationId: string; readonly messageId: string };

/** How often a running reply's calls are read again. */
export const LIVE_CALLS_MS = 3_000;

export const MESSAGE_CALLS_KEYS = {
  all: ['message-calls'] as const,
  of: (source: MessageCallsSource) =>
    [
      'message-calls',
      source.kind,
      source.kind === 'code' ? source.sessionId : source.conversationId,
      source.messageId,
    ] as const,
};

/** What reading a reply's calls needs of the API. */
type CallsApi = Pick<ApiClient, 'getCodeMessageCalls' | 'getMessageCalls'>;

export function messageCallsQuery(api: CallsApi, source: MessageCallsSource, live: boolean) {
  return queryOptions({
    queryKey: MESSAGE_CALLS_KEYS.of(source),
    queryFn: ({ signal }): Promise<MessageCalls> =>
      source.kind === 'code'
        ? api.getCodeMessageCalls(source.sessionId, source.messageId, { signal })
        : api.getMessageCalls(source.conversationId, source.messageId, { signal }),
    // The server says when it is still running too (a reply this page did not start, re-opened mid-turn).
    refetchInterval: (query) => (live || query.state.data?.running === true ? LIVE_CALLS_MS : false),
    staleTime: live ? 0 : 60_000,
  });
}

/**
 * Reads the calls of finished replies into the cache before their rows show (a chat opening, an older page put before
 * it), so each reply's line is drawn whole with the reply: it said "Finding the models…" under every reply first, then
 * grew a few lines under the newest one (2026-11-29). A reply that failed to read is left to its line.
 */
export async function prefetchMessageCalls(
  client: QueryClient,
  api: CallsApi,
  sources: readonly MessageCallsSource[],
): Promise<void> {
  await Promise.all(
    sources.map((source) =>
      client.query(messageCallsQuery(api, source, false)).catch(() => {
        // Its line reads it again and says it failed.
      }),
    ),
  );
}
