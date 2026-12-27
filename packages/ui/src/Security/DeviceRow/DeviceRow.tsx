/**
 * DeviceRow — a ListRow: the device kind's IconTile, "Chrome 141 on macOS" with "This device" (a Badge) on the
 * current one, a MetaLine (the app, roughly where, last active), and Sign out (described by the device's name) on the
 * others.
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { DeviceRowProps, MetaItem } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { Button } from '../../Button/Button.tsx';
import { IconTile } from '../../IconTile/IconTile.tsx';
import { ListRow } from '../../ListRow/ListRow.tsx';
import { appName, deviceIcon, deviceName, locationName } from '../device.ts';

export function DeviceRow({ session, onSignOut }: DeviceRowProps) {
  const titleId = useId();
  const name = deviceName(session.device);
  const where = locationName(session.location);
  const meta: MetaItem[] = [
    { id: 'app', label: appName(session.app) },
    { id: 'location', icon: 'location', label: where ?? t('ui.deviceRow.unknownLocation') },
    session.current
      ? { id: 'active', label: t('ui.deviceRow.activeNow'), tone: 'success' }
      : { id: 'active', label: t('ui.deviceRow.active'), time: session.lastActiveAt },
  ];
  return (
    <ListRow
      title={name}
      titleId={titleId}
      leading={<IconTile icon={deviceIcon(session.device.kind)} />}
      meta={meta}
      {...(session.current ? { badges: <Badge tone="accent">{t('ui.deviceRow.current')}</Badge> } : {})}
      {...(onSignOut === undefined || session.current
        ? {}
        : {
            trailing: (
              <Button
                size="sm"
                icon="signOut"
                aria-describedby={titleId}
                loading={session.pending ?? false}
                onClick={() => {
                  onSignOut(session.id);
                }}
              >
                {t('ui.deviceRow.signOut')}
              </Button>
            ),
          })}
    />
  );
}
