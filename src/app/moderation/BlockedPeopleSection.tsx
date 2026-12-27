/**
 * Settings › Blocked people (capability `moderation.blockMute`; contributed by src/app/shell/settings-sections.ts):
 * everyone the user blocked, with Unblock (announced), through StateView's four states.
 */
import { useCallback } from 'react';
import { useCopy } from '../../copy/index.ts';
import { BlockedPeopleList, StateView, useAnnounce } from '@cuckcode/ui';
import { initialsOf } from '../shell/account/local-person.ts';
import { toAsyncState } from '../shell/index.ts';
import { useBlock, useBlockedPeople } from './queries.ts';

export function BlockedPeopleSection() {
  const t = useCopy();
  const announce = useAnnounce();
  const query = useBlockedPeople();
  const block = useBlock();
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const pendingId = block.isPending ? block.variables.personId : null;
  return (
    <StateView
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
      label={t('moderation.settings.blocked.regionLabel')}
      errorTitle={t('moderation.settings.blocked.errorTitle')}
    >
      {({ blocks }) => (
        <BlockedPeopleList
          label={t('moderation.settings.blocked.label')}
          empty={t('moderation.settings.blocked.empty')}
          people={blocks.map((person) => ({
            id: person.personId,
            name: person.displayName,
            initials: initialsOf(person.displayName),
            blockedAt: person.blockedAt,
            pending: person.personId === pendingId,
          }))}
          onUnblock={(personId) => {
            const name = blocks.find((person) => person.personId === personId)?.displayName ?? '';
            block.mutate(
              { personId, blocked: false },
              {
                onSuccess: () => {
                  announce(t('moderation.block.unblocked', { name }));
                },
                onError: () => {
                  announce(t('moderation.block.failed'), 'assertive');
                },
              },
            );
          }}
        />
      )}
    </StateView>
  );
}

export const Component = BlockedPeopleSection;
