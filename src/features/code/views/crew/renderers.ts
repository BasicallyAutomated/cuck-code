/**
 * The crew's two part cards for the Code tab's AgentPartsProvider (`renderers`): "Started 3 subagents" and a
 * subagent's result, each opening that subagent's transcript. The kit draws nothing for these kinds without them.
 */
import { createElement } from 'react';
import type { AgentPartRenderers } from '@cuckcode/ui';
import { SubagentResultCard, SubagentStartedChip } from '@cuckcode/chat-ui';

export function crewRenderers(
  open: (subagentId: string) => void,
): Pick<AgentPartRenderers, 'subagent_started' | 'subagent_result'> {
  return {
    subagent_started: ({ part }) => createElement(SubagentStartedChip, { part, onOpen: open }),
    subagent_result: ({ part }) => createElement(SubagentResultCard, { part, onOpen: open }),
  };
}
