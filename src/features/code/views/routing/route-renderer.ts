/**
 * The `model_route` part's card for the Code tab's AgentPartsProvider (`renderers`; main-turn Auto, A2.39): at the
 * start of a reply the routing ladder placed, the entry it runs on (its id as the subject), its place in the list, the
 * model and effort, and the one line why, as a crew card shows a subagent's (`modelReason`). Read-only. The kit draws
 * nothing for this kind without it.
 */
import { createElement } from 'react';
import { PartCard, type AgentPartRenderers } from '@cuckcode/ui';
import { t } from '../../../../copy/index.ts';

export function modelRouteRenderers(): Pick<AgentPartRenderers, 'model_route'> {
  return {
    model_route: ({ part }) =>
      createElement(PartCard, {
        icon: 'routeLab',
        kind: t('code.agent.routePart.kind'),
        subject: part.entryId,
        mono: true,
        status:
          part.source === 'escalation'
            ? { tone: 'warning', label: t('code.agent.routePart.escalated') }
            : { tone: 'neutral', label: t('code.agent.routePart.routed') },
        meta: [
          {
            id: 'position',
            label: t('code.agent.routePart.position', { position: part.position, entries: part.entries }),
          },
          { id: 'model', label: part.modelId, mono: true },
          { id: 'effort', label: t('code.agent.routePart.effort', { effort: part.effort }) },
          { id: 'reason', label: part.reason },
        ],
      }),
  };
}
