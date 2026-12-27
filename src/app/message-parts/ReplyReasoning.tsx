/**
 * One stretch of a Code tab reply's reasoning (ReplyThinking), where it came in the reply (`replyFlow`: one block per
 * model call, apart wherever words, a call or a card came between). In a long session's history its text may be a
 * preview (`clipped`), so opened it reads the reply whole (`getCodeSessionMessage`, shared with its tool cards) and
 * shows all of it. It is still thinking only while the reply runs and nothing has come after it.
 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Message, MessagePart } from '../../api/contract/index.ts';
import { ReplyThinking } from './ReplyThinking.tsx';
import { joinedThinking, usePersistedOpen, type ThinkingPart } from './thinking.ts';
import { useServices } from '../services.ts';
import type { ReplyFlowItem } from './reply-flow.ts';
import { wholeMessageQuery, type WholeSource } from './whole-message.ts';

type ThinkingItem = Extract<ReplyFlowItem, { readonly kind: 'thinking' }>;

/** The thinking parts side by side from `at` in `parts`: the stretch that starts there. */
function stretchAt(parts: readonly MessagePart[] | undefined, at: number): ThinkingPart[] {
  const run: ThinkingPart[] = [];
  for (let index = at; index < (parts?.length ?? 0); index += 1) {
    const part = parts?.[index];
    if (part?.type !== 'thinking') break;
    run.push(part);
  }
  return run;
}

export function ReplyReasoning({
  message,
  item,
  rowKey,
  whole,
}: {
  readonly message: Message;
  readonly item: ThinkingItem;
  readonly rowKey: string;
  /** Where the reply is read whole; null: it never is. */
  readonly whole: WholeSource | null;
}) {
  const { api } = useServices();
  const slot = `parts:thinking:${String(item.at)}`;
  const clipped = stretchAt(message.parts, item.at).some((part) => part.clipped !== undefined);
  // Open from before (the row scrolled away and back): read at once.
  const [wasOpen] = usePersistedOpen(rowKey, slot);
  const [wanted, setWanted] = useState(wasOpen);
  const read = useQuery({
    ...wholeMessageQuery(api, whole ?? { sessionId: '', messageId: '' }),
    enabled: clipped && wanted && whole !== null,
  });
  const wholeParts = read.data?.parts;
  const part = useMemo(
    () => (wholeParts === undefined ? item.part : (joinedThinking([stretchAt(wholeParts, item.at)]) ?? item.part)),
    [wholeParts, item.part, item.at],
  );
  return (
    <ReplyThinking
      rowKey={rowKey}
      slot={slot}
      part={part}
      streaming={message.status === 'streaming' && item.last}
      // A reply cut short (stopped, or failed) left its last reasoning unfinished.
      stopped={(message.status === 'stopped' || message.status === 'error') && item.last}
      onOpenChange={(open) => {
        if (open) setWanted(true);
      }}
    />
  );
}
