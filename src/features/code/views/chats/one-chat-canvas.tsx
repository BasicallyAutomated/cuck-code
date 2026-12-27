/**
 * The Chat tab's canvas on this chat (one chat, lane 15d; `SessionChatHost.canvas`, src/app/session-chat): the chat as
 * the canvas reads it (`CanvasSource`: the agent's loaded messages, their changes, a reply settling), and the reply's
 * drawing: the shared reply flow with its own placed parts where they came (src/app/message-parts/placed-parts.ts:
 * approval cards, generated pictures), the host's cards for its `document` and `app` parts (research runs are not this
 * chat's), and its sources listed under it (src/app/message-parts/ReplySources.tsx).
 */
import { useMemo } from 'react';
import type { Message, MessagePart } from '../../../../api/contract/index.ts';
import type { ReplyBody } from '../../../../app/chat-surface/ChatMessage.tsx';
import { ReplyTools as SharedReplyTools, type FlowDrawers } from '../../../../app/message-parts/ReplyFlow.tsx';
import { drawsSharedPart } from '../../../../app/message-parts/placed-parts.ts';
import { SharedPlacedPart } from '../../../../app/message-parts/PlacedPart.tsx';
import { WithReplySources } from '../../../../app/message-parts/ReplySources.tsx';
import type { CanvasSource, SessionChatCanvas } from '../../../../app/session-chat/types.ts';
import { AgentPartView } from '@cuckcode/ui';
import { messageKey, type AgentController, type AgentState } from '../../state/agent.ts';

/**
 * Whether the open chat's newest reply has just settled: it ends the chat, no longer runs, and either a run was seen
 * or the reply is new since the last change heard (a quick reply can start and end between two of the controller's
 * notices, which come at most every NOTIFY_RUNNING_MS while it runs). Never on the chat's first load.
 */
function settledReply(before: AgentState, now: AgentState): Message | null {
  const last = now.messages.at(-1);
  if (before.status !== 'ready' || now.status !== 'ready' || now.running) return null;
  if (last?.role !== 'assistant' || last.status === 'streaming') return null;
  const key = messageKey(last);
  const isNew = !before.messages.some((message) => messageKey(message) === key);
  return before.running || isNew ? last : null;
}

/** The chat as the canvas reads it: the agent's messages, and a reply settling (`completed`: it ended complete). */
export function useAgentCanvasSource(agent: AgentController): CanvasSource {
  return useMemo(
    () => ({
      messages: () => agent.state().messages,
      subscribe: (listener) => agent.subscribe(listener),
      onReplySettled: (listener) => {
        let before = agent.state();
        return agent.subscribe(() => {
          const now = agent.state();
          const settled = settledReply(before, now);
          before = now;
          if (settled !== null) listener(settled.status === 'complete');
        });
      },
    }),
    [agent],
  );
}

/**
 * The parts this chat draws: its own, the shared placed kinds by their switches (`drawsSharedPart`), and the host's
 * documents and apps when it has a canvas (`withCanvas`); never a research run. Its sources are listed under it.
 */
const drawsWith =
  (withCanvas: boolean) =>
  (part: MessagePart): boolean => {
    const shared = drawsSharedPart(part);
    if (shared !== null) return shared;
    if (part.type === 'document' || part.type === 'app') return withCanvas;
    return part.type !== 'research_progress' && part.type !== 'citation';
  };

/** A reply drawn with the shared placed parts and the host's canvas cards (`Part`; absent: no canvas). */
export function useCanvasReply(Part: SessionChatCanvas['Part'] | undefined): ReplyBody {
  return useMemo(() => {
    const draw: FlowDrawers = {
      agent: (part) => <AgentPartView part={part} />,
      part: (item) =>
        drawsSharedPart(item.part) !== null ? (
          <SharedPlacedPart part={item.part} />
        ) : Part === undefined ? null : (
          <Part part={item.part} />
        ),
    };
    const draws = drawsWith(Part !== undefined);
    return function CanvasReply(props) {
      return (
        <WithReplySources message={props.message}>
          <SharedReplyTools {...props} draw={draw} draws={draws} />
        </WithReplySources>
      );
    };
  }, [Part]);
}
