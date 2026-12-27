/**
 * LoginEventRow — a ListRow: an IconTile toned by the result, the result in words ("Signed in", "Blocked") with "This
 * session" on the current one, how ("Password + authenticator code"), then a MetaLine (the device, roughly where,
 * when), and "This wasn't me" (described by the row's title and time) on the others.
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { IconName, LoginEventRowProps, LoginResultValue, MetaItem, Tone } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { Button } from '../../Button/Button.tsx';
import { IconTile } from '../../IconTile/IconTile.tsx';
import { ListRow } from '../../ListRow/ListRow.tsx';
import { deviceName, locationName, loginMethodLabel } from '../device.ts';

const RESULT_LOOK = {
  success: { icon: 'success', tone: 'success' },
  failed: { icon: 'error', tone: 'danger' },
  blocked: { icon: 'blocked', tone: 'danger' },
  'second-factor': { icon: 'warning', tone: 'warning' },
} as const satisfies Readonly<Record<LoginResultValue, { readonly icon: IconName; readonly tone: Tone }>>;

export function LoginEventRow({ event, onReport }: LoginEventRowProps) {
  const titleId = useId();
  const look = RESULT_LOOK[event.result];
  const where = locationName(event.location);
  const meta: MetaItem[] = [
    { id: 'device', label: deviceName(event.device) },
    ...(where === null ? [] : [{ id: 'location', icon: 'location' as const, label: where }]),
    { id: 'at', label: '', time: event.at },
  ];
  return (
    <ListRow
      title={t(`ui.loginEvent.result.${event.result}`)}
      titleId={titleId}
      description={loginMethodLabel(event)}
      leading={<IconTile icon={look.icon} tone={look.tone} />}
      meta={meta}
      {...(event.current ? { badges: <Badge tone="accent">{t('ui.loginEvent.current')}</Badge> } : {})}
      {...(onReport === undefined || event.current
        ? {}
        : {
            trailing: (
              <Button
                size="sm"
                variant="ghost"
                aria-describedby={titleId}
                onClick={() => {
                  onReport(event.id);
                }}
              >
                {t('ui.loginEvent.report')}
              </Button>
            ),
          })}
    />
  );
}
