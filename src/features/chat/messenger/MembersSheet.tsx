/**
 * The members of a direct, group or channel conversation (the header's Members button opens it): a Sheet listing
 * everyone with their avatar — presence on it when `messaging.presence` is on, kept live — their name and role.
 */
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { Participant } from '../../../api/contract/index.ts';
import { initialsOf } from '../../../app/shell/account/local-person.ts';
import { useCopy } from '../../../copy/index.ts';
import { Avatar, Sheet, Text } from '@cuckcode/ui';
import { useChatRuntime } from '../state/hooks.ts';
import { usePresence } from './use-messenger.ts';
import styles from './messenger.module.css';

export interface MembersSheetProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly people: readonly Participant[];
  readonly meId: string | null;
}

export function MembersSheet({ open, onOpenChange, people, meId }: MembersSheetProps) {
  const t = useCopy();
  const sorted = [...people].sort((a, b) =>
    a.id === meId ? -1 : b.id === meId ? 1 : a.displayName.localeCompare(b.displayName),
  );
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={t('chat.messenger.members.title')}>
      <ul className={styles['members']} data-ui="members-list">
        {sorted.map((person) => (
          <Member key={person.id} person={person} me={person.id === meId} />
        ))}
      </ul>
    </Sheet>
  );
}

function Member({ person, me }: { readonly person: Participant; readonly me: boolean }) {
  const t = useCopy();
  const { messenger } = useChatRuntime();
  const presence = usePresence(messenger, person.id, person.presence);
  const role =
    person.kind === 'assistant'
      ? t('chat.messenger.members.bot')
      : person.role === 'owner'
        ? t('chat.messenger.members.owner')
        : person.role === 'admin'
          ? t('chat.messenger.members.admin')
          : null;
  const name = me
    ? t('chat.messenger.members.you', { name: person.displayName })
    : t('chat.messenger.name', { name: person.displayName });
  return (
    <li className={styles['member']}>
      <Avatar
        label={name}
        size="sm"
        {...(person.kind === 'assistant'
          ? { icon: 'assistant', tone: 'accent' }
          : { initials: initialsOf(person.displayName) })}
        {...(CAPABILITIES.messaging.presence && person.kind === 'user' ? { presence } : {})}
      />
      <span className={styles['member-text']}>
        <Text truncate>{name}</Text>
        {role === null ? null : (
          <Text size="xs" tone="muted">
            {role}
          </Text>
        )}
      </span>
    </li>
  );
}
