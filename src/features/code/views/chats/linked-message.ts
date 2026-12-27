/**
 * The message a deep link names on the one chat (`SessionChatLink`, src/app/session-chat; the Chat tab's
 * `?message=`): once it is in the loaded transcript it is marked (ChatMessage `marked`), the transcript reveals its row
 * (chat-ui ChatTranscript `reveal`: into view, focused) and the host hears it (`onShown`: it drops its param). The
 * mark stays until another link names another message. A message outside the loaded history is not fetched (the chat
 * opens at its latest, as the Chat tab's links do).
 */
import { useEffect, useState } from 'react';
import type { Message } from '../../../../api/contract/index.ts';
import type { SessionChatLink } from '../../../../app/session-chat/types.ts';
import { messageKey } from '../../state/agent.ts';

/**
 * The message `id` names: the one of that id, else the one of that reply id or client id (the id it was sent under),
 * else the person's words of the turn `id` (`<turn>:in`). A Chat-tab reply brought into a session became the turn it
 * ran as (its reply id) or a turn with its own id; words nothing answered became a turn with theirs.
 */
export function namedMessage(messages: readonly Message[], id: string): Message | undefined {
  return (
    messages.find((message) => message.id === id) ??
    messages.find((message) => message.replyId === id || message.clientMessageId === id) ??
    messages.find((message) => message.id === `${id}:in`)
  );
}

/** The marked message's row key (`messageKey`), or null. */
export function useLinkedMessage(messages: readonly Message[], link: SessionChatLink | undefined): string | null {
  const [marked, setMarked] = useState<string | null>(null);
  const wanted = link?.messageId ?? null;
  const found = wanted === null ? undefined : namedMessage(messages, wanted);
  const foundKey = found === undefined ? null : messageKey(found);
  // Found: marked at once (adjusted while rendering), and the host hears it.
  if (foundKey !== null && foundKey !== marked) setMarked(foundKey);
  const onShown = link?.onShown;
  useEffect(() => {
    if (foundKey !== null) onShown?.();
  }, [foundKey, onShown]);
  return marked;
}
