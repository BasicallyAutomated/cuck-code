/**
 * BlockedPeopleList — blocked people as a RowList: per person a ListRow with the avatar, the name, when they were
 * blocked and an Unblock button described by the name (busy while `pending`).
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { BlockedPeopleListProps, BlockedPersonItem } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { Avatar } from '../../Avatar/Avatar.tsx';
import { ListRow } from '../../ListRow/ListRow.tsx';
import { RowList } from '../../RowList/RowList.tsx';

function Row({
  person,
  onUnblock,
  unblockLabel,
}: {
  readonly person: BlockedPersonItem;
  readonly onUnblock: (id: string) => void;
  readonly unblockLabel: BlockedPeopleListProps['unblockLabel'];
}) {
  const titleId = useId();
  return (
    <ListRow
      title={person.name}
      titleId={titleId}
      leading={
        <Avatar
          label={t('ui.chat.person', { name: person.name })}
          initials={person.initials}
          size="sm"
          {...(person.avatarSrc === undefined ? {} : { src: person.avatarSrc })}
        />
      }
      meta={[{ id: 'at', label: t('ui.moderation.blockedAt'), time: person.blockedAt }]}
      trailing={
        <ActionBar
          actions={[
            {
              id: 'unblock',
              label: unblockLabel ?? t('ui.moderation.unblock'),
              describedBy: titleId,
              loading: person.pending === true,
              onSelect: () => {
                onUnblock(person.id);
              },
            },
          ]}
        />
      }
    />
  );
}

export function BlockedPeopleList({ label, people, empty, onUnblock, unblockLabel }: BlockedPeopleListProps) {
  return (
    <div data-ui="blocked-people-list">
      <RowList label={label} empty={empty} isEmpty={people.length === 0}>
        {people.map((person) => (
          <Row key={person.id} person={person} onUnblock={onUnblock} unblockLabel={unblockLabel} />
        ))}
      </RowList>
    </div>
  );
}
