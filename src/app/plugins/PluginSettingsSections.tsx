/**
 * The settings sections plugins contribute (capability `plugins.runtime`), rendered in the settings dialog's group
 * each names (Advanced when it names none), after that group's own sections: a titled SettingsSection per
 * contribution, the plugin drawing its rows in its own frame.
 */
import type { SettingsGroupId } from '../../api/contract/index.ts';
import { t } from '../../copy/index.ts';
import { SettingsSection, Text } from '@cuckcode/ui';
import { PluginView } from './PluginView.tsx';
import { useLoadedPlugins, usePluginExtensions } from './use-plugins.ts';

export function PluginSettingsSections({ group }: { readonly group: SettingsGroupId }) {
  const plugins = useLoadedPlugins();
  const { settingsSections } = usePluginExtensions();
  return settingsSections.map((section) => {
    if (section.group !== group) return null;
    const plugin = plugins.find((entry) => entry.id === section.pluginId);
    if (plugin === undefined) return null;
    return (
      <SettingsSection
        key={section.key}
        headingLevel={3}
        id={`settings-plugin-${section.key.replace(/[^a-z0-9-]/gu, '-')}`}
        title={t('plugins.data', { value: section.title })}
      >
        <Text size="sm" tone="muted">
          {t('plugins.settingsBy', { plugin: plugin.manifest.name })}
        </Text>
        <PluginView
          plugin={plugin}
          title={t('plugins.data', { value: section.title })}
          view={{ kind: 'settings', id: section.id }}
        />
      </SettingsSection>
    );
  });
}
