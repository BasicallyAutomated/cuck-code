/**
 * The conversation list's messenger bits (messenger mode): a row's picture — the other person's avatar with their
 * presence (live: `presence` events re-render that row only) for a direct conversation, a people mark for a group,
 * "#" for a channel — and its unread CountBadge. The kind is also said in visually hidden text (the list's section
 * labels are drawn for sighted users only).
 */
import { memo } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { ConversationSummary, Participant } from '../../../api/contract/index.ts';
import { initialsOf } from '../../../app/shell/account/local-person.ts';
import { useCopy } from '../../../copy/index.ts';
import { Avatar, CountBadge, VisuallyHidden } from '@cuckcode/ui';
import { useChatRuntime } from '../state/hooks.ts';
import { useMeId, usePresence } from './use-messenger.ts';

export const ConversationMark = memo(function ConversationMark({
  conversation,
}: {
  readonly conversation: ConversationSummary;
}) {
  const t = useCopy();
  const meId = useMeId();
  if (conversation.kind === 'direct') {
    const other = conversation.participants.find((person) => person.id !== meId) ?? conversation.participants[0];
    return (
      <>
        {other ? <DirectAvatar person={other} /> : null}
        <VisuallyHidden>{t('chat.messenger.header.direct')}</VisuallyHidden>
      </>
    );
  }
  if (conversation.kind === 'group') {
    return <Avatar label={t('chat.messenger.sidebar.sections.groups')} icon="routePeople" size="sm" />;
  }
  return <Avatar label={t('chat.messenger.sidebar.sections.channels')} initials="#" size="sm" />;
});

function DirectAvatar({ person }: { readonly person: Participant }) {
  const t = useCopy();
  const { messenger } = useChatRuntime();
  const presence = usePresence(messenger, person.id, person.presence);
  return (
    <Avatar
      label={t('chat.messenger.name', { name: person.displayName })}
      initials={initialsOf(person.displayName)}
      size="sm"
      {...(CAPABILITIES.messaging.presence ? { presence } : {})}
    />
  );
}

export function ConversationBadge({ count }: { readonly count: number }) {
  const t = useCopy();
  return <CountBadge count={count} description={t('chat.messenger.sidebar.unread', { count })} />;
}
