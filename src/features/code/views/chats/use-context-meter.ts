/**
 * The context meter of a chat on sessions (capability `chat.usage`; the Chat tab's meter, kept on the one chat): how
 * much of the model's context window the chat fills, for the options menu's header. A session keeps no running total,
 * so it is read from the newest finished reply's AI calls (src/app/message-calls, the same cached query its info line
 * reads): its last model step that answered read the whole conversation and wrote its words, and the next message
 * starts from those (`inputTokens` + the cache's + `outputTokens`), against the window of the model that wrote it
 * (else the app's default model's). Null while there is no finished reply, no answered step, or no known window.
 */
import { useQuery } from '@tanstack/react-query';
import { CAPABILITIES } from '../../../../../config/capabilities.ts';
import type { Message, MessageCall } from '../../../../api/contract/index.ts';
import { messageCallsQuery } from '../../../../app/message-calls/index.ts';
import { useServices } from '../../../../app/services.ts';

export interface ContextUse {
  readonly usedTokens: number;
  readonly contextWindow: number;
}

/** The newest reply that has ended (its calls are all in). */
const lastEnded = (messages: readonly Message[]): Message | undefined =>
  messages.findLast((message) => message.role === 'assistant' && message.status !== 'streaming');

/** The step that wrote the reply last: a model step (this app's or an outside engine's) that answered. */
const lastAnswered = (calls: readonly MessageCall[]): MessageCall | undefined =>
  calls.findLast(
    (call) =>
      call.subagentId === null &&
      (call.role === 'coder' || call.role === 'engine') &&
      (call.outcome === 'ok' || call.outcome === 'fellBack'),
  );

export function useContextMeter(sessionId: string | null, messages: readonly Message[]): ContextUse | null {
  const { api } = useServices();
  const reply = CAPABILITIES.chat.usage && sessionId !== null ? lastEnded(messages) : undefined;
  const source = { kind: 'code' as const, sessionId: sessionId ?? '', messageId: reply?.replyId ?? reply?.id ?? '' };
  const calls = useQuery({ ...messageCallsQuery(api, source, false), enabled: reply !== undefined });
  // The same list the options menu's model rows read.
  const models = useQuery({
    queryKey: ['code', 'models'],
    queryFn: ({ signal }) => api.listModels({ signal }),
    staleTime: 5 * 60_000,
    retry: false,
    enabled: reply !== undefined,
  });
  if (reply === undefined || calls.data === undefined || models.data === undefined) return null;
  const step = lastAnswered(calls.data.calls);
  if (step === undefined) return null;
  const modelId = step.modelId ?? calls.data.generatedModelId;
  const listed = models.data.models;
  const contextWindow =
    listed.find((model) => model.id === modelId)?.contextWindow ??
    listed.find((model) => model.id === models.data.defaultModelId)?.contextWindow;
  if (contextWindow === undefined) return null;
  return {
    usedTokens: step.inputTokens + step.cacheReadTokens + step.cacheWriteTokens + step.outputTokens,
    contextWindow,
  };
}
