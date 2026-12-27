/**
 * The chat's agent queries (config/capabilities.ts › chat: assistantPicker, contextTools): the custom assistants for
 * the new-chat picker and one conversation's context (memory, connectors, knowledge bases). Keys live under the chat's
 * root, so they go with the chat's cache. The saved prompts "/" lists are every composer's
 * (src/app/chat-surface/composer/slash-menu.tsx).
 */
import { queryOptions } from '@tanstack/react-query';
import type { ApiClient } from '../../../api/index.ts';

const ROOT = 'chat';

export const agentKeys = {
  assistants: () => [ROOT, 'agent', 'assistants'] as const,
  context: (conversationId: string) => [ROOT, 'agent', 'context', conversationId] as const,
  newContext: (temporary: boolean) => [ROOT, 'agent', 'new-context', temporary] as const,
};

/** Mutation key of the tools menu's changes (pending state, one at a time per conversation). */
export const CONTEXT_MUTATION_KEY = [ROOT, 'agent', 'context', 'update'] as const;

/** The custom assistants (`chat.assistantPicker`): fetched once per session (they change in the Agents tab). */
export function assistantsQueryOptions(api: ApiClient) {
  return queryOptions({
    queryKey: agentKeys.assistants(),
    queryFn: ({ signal }) => api.listAssistants({ signal }),
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** What a chat not created yet would start with (`chat.contextTools`, /chat): fetched when its tools menu opens. */
export function newContextQueryOptions(api: ApiClient, temporary: boolean) {
  return queryOptions({
    queryKey: agentKeys.newContext(temporary),
    queryFn: ({ signal }) => api.getNewConversationContext(temporary ? { temporary: true } : {}, { signal }),
    staleTime: 60_000,
    retry: false,
  });
}

/** One conversation's context (`chat.contextTools`): fetched when its tools menu opens. */
export function contextQueryOptions(api: ApiClient, conversationId: string) {
  return queryOptions({
    queryKey: agentKeys.context(conversationId),
    queryFn: ({ signal }) => api.getConversationContext(conversationId, { signal }),
    staleTime: 60_000,
    retry: false,
  });
}
