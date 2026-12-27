/**
 * The notification center's bell (capability `notifications.center`): a rail NavAction in the rail's foot
 * (medium/expanded) that opens a Popover beside the rail, or an IconButton in the compact header that opens a
 * bottom Sheet. Both carry the unread count (described as "3 unread", never part of the name) and hold the same
 * NotificationPanel. The panel's queries run only while it is open; the count always.
 */
import { useState } from 'react';
import { useCopy } from '../../../copy/index.ts';
import { IconButton, Popover, Sheet } from '@cuckcode/ui';
import { NotificationPanel } from './NotificationPanel.tsx';
import { useNotificationCount } from './use-notifications.ts';

export function NotificationBell({ placement }: { readonly placement: 'rail' | 'header' }) {
  const t = useCopy();
  const [open, setOpen] = useState(false);
  const count = useNotificationCount().data?.unreadCount ?? 0;
  const close = (): void => {
    setOpen(false);
  };

  if (placement === 'rail') {
    return (
      <Popover
        trigger={{
          icon: 'notifications',
          label: t('shell.notifications.openRail'),
          railLabel: t('shell.notifications.navLabel'),
          appearance: 'rail',
          badge: count,
        }}
        title={t('shell.notifications.title')}
        open={open}
        onOpenChange={setOpen}
      >
        {open ? <NotificationPanel onDone={close} /> : null}
      </Popover>
    );
  }
  return (
    <>
      <IconButton
        icon="notifications"
        variant="ghost"
        label={t('shell.notifications.open')}
        badge={count}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setOpen(true);
        }}
      />
      <Sheet open={open} onOpenChange={setOpen} title={t('shell.notifications.title')} edge="bottom">
        {open ? <NotificationPanel onDone={close} /> : null}
      </Sheet>
    </>
  );
}
