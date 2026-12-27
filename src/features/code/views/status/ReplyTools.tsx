/**
 * The Code tab's door to the shared drawing of a reply (src/app/message-parts/ReplyFlow.tsx): the desk transcript,
 * the projectless chat and the phone draw a reply from here, the Chat tab's rows from the same module (2026-12-02,
 * one chat everywhere: one model and one drawing of a reply, in the order it happened). What is the Code tab's own:
 * its agent cards (the library's part registry, AgentPartView), drawn where they came.
 */
import type { ComponentProps } from 'react';
import { AgentPartView } from '@cuckcode/ui';
import {
  FlowItem as SharedFlowItem,
  ReplyTools as SharedReplyTools,
  ToolGroup as SharedToolGroup,
  type FlowDrawers,
} from '../../../../app/message-parts/ReplyFlow.tsx';

export { GROUP_STEP, LIVE_TAIL, type RowContext } from '../../../../app/message-parts/ReplyFlow.tsx';

const CODE_DRAWERS: FlowDrawers = { agent: (part) => <AgentPartView part={part} /> };

/** The reply, everything it draws in the order it happened. */
export function ReplyTools(props: Omit<ComponentProps<typeof SharedReplyTools>, 'draw'>) {
  return <SharedReplyTools {...props} draw={CODE_DRAWERS} />;
}

/** One item of a reply, drawn as the desk draws it. */
export function FlowItem({ context, ...props }: ComponentProps<typeof SharedFlowItem>) {
  return <SharedFlowItem {...props} context={{ ...context, draw: CODE_DRAWERS }} />;
}

/** The row a reply's folded calls go under (the desk's and the phone's alike), opened a step at a time. */
export function ToolGroup({ context, ...props }: ComponentProps<typeof SharedToolGroup>) {
  return <SharedToolGroup {...props} context={{ ...context, draw: CODE_DRAWERS }} />;
}
