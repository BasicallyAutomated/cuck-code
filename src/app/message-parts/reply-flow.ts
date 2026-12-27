/**
 * A reply as what it draws, in the order it happened: the chat kit's one model of a reply
 * (packages/chat-ui/src/reply/flow.ts: `replyFlowOf`, `flowRows`), which the Code desk transcript, the phone's
 * timeline and the Chat tab's rows all draw (2026-11-30, the owner: one model, so a change to the order updates all;
 * 2026-12-02, one chat everywhere: the Chat tab joins), with what this app
 * decides about it: whether reasoning shows (`chat.thinking`), each stretch of words' render document (`textDocKey`),
 * and the tools whose own card shows them.
 *
 * Each stretch of words is its own render document, streamed into while the reply runs. A reply with no text part
 * (saved before words were placed) has its words last, from `content`, in the reply's own document.
 */
import {
  flowRowKey,
  flowRows,
  placesWords,
  replyFlowOf,
  replyRowKey,
  type FlowRow,
  type FoldedItem,
  type PlacedPart,
  type ReplyFlowItem,
  type ReplyFlowOptions,
  type ReplyItem,
} from '@cuckcode/chat-ui';
import type { Message } from '../../api/contract/index.ts';
import { textDocKey, type RenderRequestItem } from '../markdown/index.ts';
import { thinkingShown } from './thinking.ts';

export {
  flowRowKey,
  flowRows,
  placesWords,
  type FlowRow,
  type FoldedItem,
  type PlacedPart,
  type ReplyFlowItem,
  type ReplyFlowOptions,
  type ReplyItem,
};

/** Tools whose own card shows them (a command card, live): their calls get no tool card of their own. */
export const TOOLS_WITH_OWN_CARD: ReadonlySet<string> = new Set(['run_command', 'run_on_machine']);

/** What this app decides about drawing a reply (read when drawn: a test may flip `chat.thinking`). */
const optionsNow = (draws?: ReplyFlowOptions['draws']): ReplyFlowOptions => ({
  showThinking: thinkingShown(),
  textKey: textDocKey,
  ownCardTools: TOOLS_WITH_OWN_CARD,
  ...(draws === undefined ? {} : { draws }),
});

/**
 * The render documents of a reply's words: one per stretch (`textDocKey`) when its parts place them, else one with its
 * whole `content` under the reply's own key. Empty stretches are left out (nothing to render).
 */
export function textDocsOf(message: Message): { readonly key: string; readonly content: string }[] {
  const key = replyRowKey(message);
  if (!placesWords(message)) return message.content === '' ? [] : [{ key, content: message.content }];
  return (message.parts ?? []).flatMap((part, index) =>
    part.type === 'text' && part.text !== '' ? [{ key: textDocKey(key, index), content: part.text }] : [],
  );
}

/** What `renderMessages` is asked for a session's replies (each stretch of words its own document). */
export function replyRenderItems(messages: readonly Message[], conversationId: string): RenderRequestItem[] {
  return messages
    .filter((message) => message.role === 'assistant')
    .flatMap((message) => textDocsOf(message).map((doc) => ({ ...doc, conversationId })));
}

/**
 * A reply in order (the shared model, `replyFlowOf`), with this app's choices. `draws`: which parts the tab draws at
 * all (the Chat tab's capabilities, and its own placed kinds); absent, the Code tab's.
 */
export function replyFlow(message: Message, draws?: ReplyFlowOptions['draws']): ReplyFlowItem[] {
  return replyFlowOf(message, optionsNow(draws));
}

/** A reply's cards in order (its agent parts and tool calls), without its reasoning and words. */
export function replyItems(message: Message): ReplyItem[] {
  return replyFlow(message).filter((item): item is ReplyItem => item.kind === 'agent' || item.kind === 'tool');
}
