/**
 * The `choice_pick` part's card for the Code tab's AgentPartsProvider (`renderers`; A2c.6): at the start of the turn a
 * pick on a Choices page started, the option the person picked (its title as the subject), the question it answered
 * and when. Read-only: the pick is made. The kit draws nothing for this kind without it.
 */
import { createElement } from 'react';
import { PartCard, type AgentPartRenderers } from '@cuckcode/ui';
import { t } from '../../../../copy/index.ts';

export function choicePickRenderers(): Pick<AgentPartRenderers, 'choice_pick'> {
  return {
    choice_pick: ({ part }) =>
      createElement(PartCard, {
        icon: 'help',
        kind: t('code.choices.pickPart.kind'),
        subject: part.option.title,
        status: { tone: 'success', label: t('code.choices.pickPart.status') },
        meta: [
          { id: 'question', label: part.question },
          { id: 'picked', label: t('code.choices.pickPart.pickedAt'), time: part.pickedAt },
        ],
      }),
  };
}
