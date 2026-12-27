/**
 * What a page of a coding session's history reads before it shows (`AgentControllerOptions.prepare`): each finished
 * reply's calls, for the info line under it (../../../app/message-calls), so the page is drawn whole at once.
 */
import type { QueryClient } from '@tanstack/react-query';
import type { ApiClient } from '../../../api/index.ts';
import type { Message } from '../../../api/contract/index.ts';
import { prefetchMessageCalls } from '../../../app/message-calls/index.ts';

export function preparePage(
  client: QueryClient,
  api: Pick<ApiClient, 'getCodeMessageCalls' | 'getMessageCalls'>,
): (messages: readonly Message[], sessionId: string) => Promise<void> {
  return (messages, sessionId) =>
    prefetchMessageCalls(
      client,
      api,
      messages.flatMap((message) =>
        message.role === 'assistant' && message.status !== 'streaming'
          ? [{ kind: 'code', sessionId, messageId: message.replyId ?? message.id } as const]
          : [],
      ),
    );
}
