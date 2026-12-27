/**
 * Settings › Updates (CAPABILITIES.lifecycle.autoUpdate; contributed through src/app/shell/settings-sections.ts): the
 * release channel and where the update stands, with "Check for updates" and "Restart to update" (the library's
 * UpdateStatus). Listed only where the platform has updates (inside the desktop app, not on the page it serves on the
 * network); rendered where it has none (the web, mobile) it says the app is updated for you.
 */
import { useState } from 'react';
import { useCopy } from '../../../copy/index.ts';
import type { UpdateChannel } from '../../../platform/index.ts';
import { Select, SettingRow, Text, UpdateStatus } from '@cuckcode/ui';
import { useUpdateController, useUpdateState } from './use-updates.ts';

export function UpdatesSection() {
  const t = useCopy();
  const controller = useUpdateController();
  const state = useUpdateState(controller);
  const [channel, setChannel] = useState<UpdateChannel>(() => controller?.channel() ?? 'stable');

  if (controller === null) {
    return (
      <SettingRow>
        <Text tone="muted">{t('lifecycle.update.settings.notHere')}</Text>
      </SettingRow>
    );
  }

  return (
    <>
      <SettingRow>
        <Select
          label={t('lifecycle.update.settings.channel')}
          description={t('lifecycle.update.settings.channelDescription')}
          value={channel}
          options={[
            { value: 'stable', label: t('lifecycle.update.settings.stable') },
            { value: 'beta', label: t('lifecycle.update.settings.beta') },
          ]}
          onChange={(next) => {
            setChannel(next);
            controller.setChannel(next);
          }}
        />
      </SettingRow>
      <SettingRow>
        <UpdateStatus
          state={state}
          onCheck={() => {
            void controller.check();
          }}
          onRestart={() => {
            void controller.restart();
          }}
        />
      </SettingRow>
    </>
  );
}

export const Component = UpdatesSection;
