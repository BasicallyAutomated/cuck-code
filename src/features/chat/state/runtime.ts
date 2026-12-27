/**
 * The chat runtime: everything chat keeps outside React, created once per app services (module-level, via a
 * WeakMap) so it outlives route changes: coming back to a conversation finds its timeline as it was.
 *
 * Holds the RowUiStore, the UI store (drafts, the message being edited), messenger mode's runtime and one
 * ConversationTimeline per conversation with history in the query cache. When a conversation's history query is
 * garbage-collected (QueryCache `removed`), its rows, render cache entries and row UI state go with it.
 *
 * Since one chat step 17 the chat store holds messenger conversations only (an assistant chat is a session, the one
 * chat's): the StreamManager, its MessageStore, the client queue and the watch of a reply the server ran went with
 * the old assistant view.
 */
import { brand } from '#brand';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { InfiniteQueryObserver, type Query, type QueryClient } from '@tanstack/react-query';
import { toApiErrorBody } from '../../../app/shell/index.ts';
import type { AppServices } from '../../../app/services.ts';
import { registerDevApi } from '../../../dev/probes.ts';
import { asSafeStorage } from '../../../platform/index.ts';
import type { Id } from '../../../api/contract/index.ts';
import { MessengerRuntime } from '../messenger/runtime.ts';
import { ConversationTimeline, type HistorySource } from './conversation-timeline.ts';
import { chatKeys, messagesKeyConversation, messagesQueryOptions, windowViewportHeight } from './queries.ts';
import { RowUiStore } from './row-ui-store.ts';
import { createChatUiStore, type ChatUiStoreHandle } from './ui-store.ts';

export interface ChatRuntime {
  readonly services: AppServices;
  readonly rowUi: RowUiStore;
  readonly ui: ChatUiStoreHandle;
  /** Messenger mode (`CAPABILITIES.messaging.enabled`): its live updates, stores and outbox; null when off. */
  readonly messenger: MessengerRuntime | null;
  /** The conversation's history controller (created on first use). */
  timeline(conversationId: Id): ConversationTimeline;
  /**
   * Dev/e2e: seeds the mock backend with `count` messages for a conversation, then loads history pages (parsed,
   * inserted) until at least `count` rows are loaded or the beginning is reached.
   */
  preload(conversationId: Id, count: number): Promise<void>;
  dispose(): void;
}

const runtimes = new WeakMap<AppServices, ChatRuntime>();

export function getChatRuntime(services: AppServices): ChatRuntime {
  let runtime = runtimes.get(services);
  if (!runtime) {
    runtime = createChatRuntime(services);
    runtimes.set(services, runtime);
  }
  return runtime;
}

/** Disposes the runtime of `services` (tests; the app keeps its runtime for the document's lifetime). */
export function disposeChatRuntime(services: AppServices): void {
  runtimes.get(services)?.dispose();
  runtimes.delete(services);
}

function createChatRuntime(services: AppServices): ChatRuntime {
  const { api, markdown, queryClient, platform } = services;
  const rowUi = new RowUiStore();
  const ui = createChatUiStore(asSafeStorage(platform.storage));
  const timelines = new Map<Id, ConversationTimeline>();

  const timeline = (conversationId: Id): ConversationTimeline => {
    let found = timelines.get(conversationId);
    if (!found) {
      found = new ConversationTimeline({
        conversationId,
        markdown,
        toErrorBody: toApiErrorBody,
        viewportHeight: windowViewportHeight,
        minRowHeight: brand.layout.minRowEstimatePx,
      });
      timelines.set(conversationId, found);
    }
    return found;
  };

  const evict = (conversationId: Id): void => {
    const found = timelines.get(conversationId);
    markdown.evictConversation(conversationId);
    if (found) {
      rowUi.forget(found.index.ids);
      found.dispose();
      timelines.delete(conversationId);
    }
  };

  const offCache = queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'removed') return;
    const { queryKey } = event.query as Query;
    const conversationId = messagesKeyConversation(queryKey);
    if (conversationId === undefined) return;
    evict(conversationId);
  });

  const preload = async (conversationId: Id, count: number): Promise<void> => {
    await services.apiHandle.preloadMessages?.(conversationId, count);
    // The thread was replaced on the server: forget what this client had of it.
    queryClient.removeQueries({ queryKey: chatKeys.messages(conversationId) });
    queryClient.removeQueries({ queryKey: chatKeys.conversation(conversationId) });
    evict(conversationId);
    await queryClient.invalidateQueries({ queryKey: chatKeys.conversations() });
    await loadHistory(queryClient, services, timeline(conversationId), count);
  };

  const unregisterDev = registerDevApi('preloadMessages', preload);

  const messenger = CAPABILITIES.messaging.enabled
    ? new MessengerRuntime({ api, markdown, queryClient, existing: (id) => timelines.get(id), timeline })
    : null;

  return {
    services,
    rowUi,
    ui,
    messenger,
    timeline,
    preload,
    dispose() {
      unregisterDev();
      messenger?.dispose();
      offCache();
      ui.dispose();
      for (const found of timelines.values()) found.dispose();
      timelines.clear();
    },
  };
}

/** Loads (and parses, and inserts) history pages with a standalone observer until `count` rows exist. */
async function loadHistory(
  queryClient: QueryClient,
  services: AppServices,
  controller: ConversationTimeline,
  count: number,
): Promise<void> {
  const observer = new InfiniteQueryObserver(
    queryClient,
    messagesQueryOptions(services.api, controller.conversationId),
  );
  // Subscribed while loading so the query stays active; afterwards it is garbage-collected normally.
  const unsubscribe = observer.subscribe(() => undefined);
  const source: HistorySource = {
    fetchPreviousPage: (options) => observer.fetchPreviousPage(options),
  };
  const detach = controller.attach(source);
  try {
    const first = await queryClient.infiniteQuery(messagesQueryOptions(services.api, controller.conversationId));
    await controller.sync(first);
    while (controller.index.size < count && controller.hasOlder && controller.state.edge !== 'error') {
      await controller.fetchOlder();
    }
  } finally {
    detach();
    unsubscribe();
  }
}
