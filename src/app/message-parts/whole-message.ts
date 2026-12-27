/**
 * A saved reply whole (`getCodeSessionMessage`): a page of a long session's history carries a long tool call's
 * arguments, a tool's result and the reasoning as previews (`MessagePart.clipped`), so the card a person opens reads
 * the message once (kept: a saved reply never changes) and shows its whole part. Nothing is read for a part that is
 * whole, so a short session never asks.
 */
import { queryOptions } from '@tanstack/react-query';
import type { ApiClient } from '../../api/index.ts';
import type { Message, MessagePart } from '../../api/contract/index.ts';

/** Where a reply's whole form is read: its session and its saved id (its turn's). */
export interface WholeSource {
  readonly sessionId: string;
  readonly messageId: string;
}

type ToolCallPart = Extract<MessagePart, { readonly type: 'tool_call' }>;
type ToolResultPart = Extract<MessagePart, { readonly type: 'tool_result' }>;

export const WHOLE_MESSAGE_KEY = (source: WholeSource) =>
  ['code', 'whole-message', source.sessionId, source.messageId] as const;

export function wholeMessageQuery(api: Pick<ApiClient, 'getCodeSessionMessage'>, source: WholeSource) {
  return queryOptions({
    queryKey: WHOLE_MESSAGE_KEY(source),
    queryFn: ({ signal }): Promise<Message> =>
      api.getCodeSessionMessage(source.sessionId, source.messageId, { signal }),
    staleTime: Infinity,
  });
}

/** A part is only a preview in the page it came with. */
export const isClipped = (part: { readonly clipped?: number } | null): boolean => part?.clipped !== undefined;

/** The call `callId` and its result as the whole message has them (null: not in it). */
export function wholeToolOf(
  message: Message,
  callId: string,
): { readonly call: ToolCallPart; readonly result: ToolResultPart | null } | null {
  const parts = message.parts ?? [];
  const call = parts.find((part): part is ToolCallPart => part.type === 'tool_call' && part.id === callId);
  if (call === undefined) return null;
  const result = parts.find(
    (part): part is ToolResultPart => part.type === 'tool_result' && part.toolCallId === callId,
  );
  return { call, result: result ?? null };
}
