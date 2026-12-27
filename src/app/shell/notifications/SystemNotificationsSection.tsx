/**
 * The settings section for system notifications on this device (capability `notifications.osNotifications`;
 * contributed through src/app/shell/settings-sections.ts like a feature's section). Turning the switch on asks
 * the platform for permission — the only place the app ever asks — and keeps it off if the user declines; blocked
 * or unavailable notifications are explained instead.
 */
import { useState } from 'react';
import { useCopy } from '../../../copy/index.ts';
import type { NotificationPermissionState } from '../../../platform/index.ts';
import { SettingRow, Switch, useToast } from '@cuckcode/ui';
import { useServices } from '../../services.ts';
import { readSystemNotifications, writeSystemNotifications } from './system-notifications.ts';

export function SystemNotificationsSection() {
  const t = useCopy();
  const { platform } = useServices();
  const toast = useToast();
  const adapter = platform.notifications;
  const [permission, setPermission] = useState<NotificationPermissionState>(
    () => adapter?.permission() ?? 'unsupported',
  );
  const [enabled, setEnabled] = useState(() => readSystemNotifications(platform.storage));
  const on = enabled && permission === 'granted';

  const onChange = (next: boolean): void => {
    if (!next) {
      setEnabled(false);
      writeSystemNotifications(platform.storage, false);
      return;
    }
    if (adapter === undefined) return;
    if (adapter.permission() === 'granted') {
      setEnabled(true);
      writeSystemNotifications(platform.storage, true);
      return;
    }
    // Called inside the switch's click: browsers only show the prompt for a user gesture.
    void adapter.requestPermission().then((answer) => {
      setPermission(answer);
      const granted = answer === 'granted';
      setEnabled(granted);
      writeSystemNotifications(platform.storage, granted);
      if (!granted) toast.show({ title: t('shell.notifications.settings.requestFailed'), tone: 'warning' });
    });
  };

  const description =
    permission === 'unsupported'
      ? t('shell.notifications.settings.unsupported')
      : permission === 'denied'
        ? t('shell.notifications.settings.denied')
        : t('shell.notifications.settings.description');

  return (
    <SettingRow>
      <Switch
        label={t('shell.notifications.settings.label')}
        description={description}
        checked={on}
        disabled={permission === 'unsupported' || permission === 'denied'}
        onChange={onChange}
      />
    </SettingRow>
  );
}

export const Component = SystemNotificationsSection;
