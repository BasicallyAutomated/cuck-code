/**
 * The hub cards' part renderers for the Code tab's AgentPartsProvider (`renderers`; hub API 2.3) and the phone's
 * timeline (`renderStep`): a proposal parked in AutoHUB and a staged Front Pages publish, each with the person's
 * buttons (./HubCard.tsx). The kit draws nothing for these kinds without them.
 */
import { createElement, type ReactNode } from 'react';
import type { AgentPart } from '../../../../api/contract/index.ts';
import type { AgentPartRenderers } from '@cuckcode/ui';
import { HubCard } from './HubCard.tsx';

export function hubCardRenderers(): Pick<AgentPartRenderers, 'hub_approval' | 'hub_publish'> {
  return {
    hub_approval: ({ part }) => createElement(HubCard, { part }),
    hub_publish: ({ part }) => createElement(HubCard, { part }),
  };
}

/** The phone timeline's step for a hub card (undefined for every other kind: the timeline draws it). */
export function renderHubStep(part: AgentPart): ReactNode | undefined {
  return part.type === 'hub_approval' || part.type === 'hub_publish' ? createElement(HubCard, { part }) : undefined;
}
