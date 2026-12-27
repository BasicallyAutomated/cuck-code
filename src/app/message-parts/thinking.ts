/**
 * A reply's reasoning, shared by every chat that draws it (the Chat tab's rows and the Code tab's agent replies): the
 * parts side by side that are one stretch of reasoning (`thinkingOfParts`), the one block they join into
 * (`joinedThinking`), and the collapsible "Thinking…" / "Thought for N seconds" block (`ReplyThinking`). The whole
 * reasoning is shown when it is open, not its newest word: a reply saved before parts grew in place held one part per
 * streamed word, so side-by-side parts join with nothing between them.
 */
import { use, useState } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { MessagePart } from '../../api/contract/index.ts';
import { MarkdownUiStateContext, type RowKey } from '../markdown/index.ts';
import type { ChatPartStatus } from '@cuckcode/ui';
// The joining is the chat kit's one model of a reply's reasoning (the desk and the phone draw the same blocks).
import { joinedThinking } from '@cuckcode/chat-ui/internal/reply/flow.ts';

export { joinedThinking };
export type ThinkingPart = Extract<MessagePart, { readonly type: 'thinking' }>;

/** An open/closed state kept in the row UI store (it survives the row being virtualized away and back). */
export function usePersistedOpen(rowKey: RowKey, slot: string): readonly [boolean, (open: boolean) => void] {
  const store = use(MarkdownUiStateContext);
  const [open, setOpen] = useState(() => store?.get(rowKey, slot) === 1);
  return [
    open,
    (next) => {
      setOpen(next);
      store?.set(rowKey, slot, next ? 1 : 0);
    },
  ];
}

/** Where a streamed part is: still arriving while its reply streams and it is unfinished, else done or cut short. */
export function partStatus(finished: boolean, streaming: boolean, stopped: boolean): ChatPartStatus {
  if (finished) return 'complete';
  if (streaming) return 'streaming';
  return stopped ? 'stopped' : 'complete';
}

/** Whether replies show their reasoning at all (`chat.thinking`), for a view that places each stretch itself. */
export function thinkingShown(): boolean {
  return CAPABILITIES.chat.thinking;
}

/** The reasoning of a message's parts as the one block to draw (null: none, or `chat.thinking` is off). */
export function thinkingOfParts(parts: readonly MessagePart[] | undefined): ThinkingPart | null {
  if (parts === undefined || !CAPABILITIES.chat.thinking) return null;
  const runs: ThinkingPart[][] = [];
  let previous: MessagePart['type'] | null = null;
  for (const part of parts) {
    if (part.type === 'thinking') {
      // Side by side is one stretch of reasoning; a part after something else (a tool call) starts the next call's.
      if (previous === 'thinking') runs.at(-1)?.push(part);
      else runs.push([part]);
    }
    previous = part.type;
  }
  return joinedThinking(runs);
}
