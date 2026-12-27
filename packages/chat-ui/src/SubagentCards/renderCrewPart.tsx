/**
 * The crew's parts for a reply's flow: `subagent_started` as its chip, `subagent_result` as its card;
 * anything else is left to the kit (`undefined`).
 */
import type { ReactNode } from 'react';
import type { MessagePart } from '../types.ts';
import { SubagentResultCard } from './SubagentResultCard.tsx';
import { SubagentStartedChip } from './SubagentStartedChip.tsx';

export function renderCrewPart(part: MessagePart, onOpen: (subagentId: string) => void): ReactNode | undefined {
  switch (part.type) {
    case 'subagent_started':
      return <SubagentStartedChip key={part.id} part={part} onOpen={onOpen} />;
    case 'subagent_result':
      return <SubagentResultCard key={part.id} part={part} onOpen={onOpen} />;
    default:
      return undefined;
  }
}
