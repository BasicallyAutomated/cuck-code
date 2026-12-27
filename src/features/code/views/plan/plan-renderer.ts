/** The plan's card for the Code tab's AgentPartsProvider (`renderers`): ./PlanCard.tsx. */
import type { AgentPartRenderers } from '@cuckcode/ui';
import { PlanCard } from './PlanCard.tsx';

export function planRenderers(): Pick<AgentPartRenderers, 'plan'> {
  return { plan: PlanCard };
}
