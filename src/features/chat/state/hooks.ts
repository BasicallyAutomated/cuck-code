/**
 * React bindings for the chat runtime. Every hook subscribes to exactly one external store slice through
 * useSyncExternalStore, so a component re-renders only when what it reads changed.
 */
import { useInfiniteQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useServices } from '../../../app/services.ts';
import type { ConversationTimeline, TimelineState } from './conversation-timeline.ts';
import type { FollowStore } from './follow-store.ts';
import { messagesQueryOptions } from './queries.ts';
import { getChatRuntime, type ChatRuntime } from './runtime.ts';
import type { RowKey, TimelineIndex, TimelineMembership, TimelineRow } from './timeline-index.ts';

export function useChatRuntime(): ChatRuntime {
  return getChatRuntime(useServices());
}

export function useTimelineState(controller: ConversationTimeline): TimelineState {
  return useSyncExternalStore(controller.subscribe, controller.getState);
}

export function useMembership(index: TimelineIndex): TimelineMembership {
  return useSyncExternalStore(index.subscribe, () => index.membership);
}

export function useTimelineRow(index: TimelineIndex, key: RowKey): TimelineRow | undefined {
  const subscribe = useCallback((listener: () => void) => index.subscribeRow(key, listener), [index, key]);
  return useSyncExternalStore(subscribe, () => index.get(key));
}

export interface HistoryHandle {
  readonly controller: ConversationTimeline;
  readonly status: 'pending' | 'error' | 'success';
  readonly error: unknown;
  readonly retry: () => void;
}

/**
 * A conversation's history: the infinite query (kept active while the conversation is open) reconciled into
 * its ConversationTimeline. Pages the query gains are parsed and inserted by the controller; the controller
 * pages through this observer.
 */
export function useHistory(runtime: ChatRuntime, conversationId: string): HistoryHandle {
  const { api } = runtime.services;
  const controller = runtime.timeline(conversationId);
  const query = useInfiniteQuery(messagesQueryOptions(api, conversationId));
  const { data, fetchPreviousPage, refetch } = query;

  useEffect(
    () =>
      controller.attach({
        fetchPreviousPage: (options) => fetchPreviousPage(options),
      }),
    [controller, fetchPreviousPage],
  );

  useEffect(() => {
    void controller.sync(data);
  }, [controller, data]);

  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);

  return { controller, status: query.status, error: query.error, retry };
}

/** The follow flag (only "Jump to latest" subscribes to it). */
export function useSticky(follow: FollowStore): boolean {
  return useSyncExternalStore(follow.subscribe, follow.isSticky);
}
