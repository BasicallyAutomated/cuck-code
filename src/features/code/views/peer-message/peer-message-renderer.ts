/**
 * The `peer_message` part's card for the Code tab's AgentPartsProvider (`renderers`; the kit draws nothing for this
 * kind without it): a message another of the person's chats sent this one (`send_message`), where the reply read it.
 * The sending chat's title as the subject, its agent name and project, whether it waited for this reply (sent while the
 * chat was idle or stopped) or arrived between two of its steps, and the words themselves as plain text. Another
 * agent's words: marked untrusted, never drawn as the person's, and the card has no action.
 */
import { createElement } from 'react';
import { PartCard, Text, type AgentPartRenderers, type MetaItem } from '@cuckcode/ui';
import { t } from '../../../../copy/index.ts';

export function peerMessageRenderers(): Pick<AgentPartRenderers, 'peer_message'> {
  return {
    peer_message: ({ part }) => {
      const meta: MetaItem[] = [
        { id: 'from', label: part.fromName, mono: true },
        ...(part.fromProjectName === null
          ? []
          : [{ id: 'project', label: t('code.agent.peerMessage.project', { project: part.fromProjectName }) }]),
        {
          id: 'delivery',
          label: part.delivery === 'queued' ? t('code.agent.peerMessage.queued') : t('code.agent.peerMessage.live'),
          time: part.sentAt,
        },
      ];
      return createElement(
        PartCard,
        {
          icon: 'message',
          kind: t('code.agent.peerMessage.kind'),
          subject: part.fromTitle,
          status: { tone: 'neutral', label: t('code.agent.peerMessage.untrusted') },
          meta,
        },
        createElement(Text, { as: 'p', preserveLines: true, children: part.text }),
      );
    },
  };
}
