/**
 * SessionList — a RowList of DeviceRows, this device first then by last activity (newest first), and an ActionBar
 * with "Sign out of all other sessions" under it while there are others.
 */
import { t } from '../../adapters/strings.ts';
import type { SessionListProps } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { RowList } from '../../RowList/RowList.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { DeviceRow } from '../DeviceRow/DeviceRow.tsx';
import { orderSessions } from '../device.ts';

export function SessionList({
  label,
  sessions,
  onSignOut,
  onSignOutOthers,
  signingOutOthers = false,
}: SessionListProps) {
  const others = sessions.some((session) => !session.current);
  return (
    <Stack gap="3">
      <RowList label={label} isEmpty={sessions.length === 0}>
        {orderSessions(sessions).map((session) => (
          <DeviceRow key={session.id} session={session} {...(onSignOut === undefined ? {} : { onSignOut })} />
        ))}
      </RowList>
      {onSignOutOthers !== undefined && others ? (
        <ActionBar
          label={t('ui.sessionList.actions')}
          actions={[
            {
              id: 'sign-out-others',
              label: t('ui.sessionList.signOutOthers'),
              icon: 'signOut',
              variant: 'danger',
              loading: signingOutOthers,
              onSelect: onSignOutOthers,
            },
          ]}
        />
      ) : null}
    </Stack>
  );
}
