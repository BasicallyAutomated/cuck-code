/**
 * The settings sections plugins contribute, as the dialog's navigation and search need them: which group each is in
 * and its title. The group page draws them (src/app/plugins/PluginSettingsSections.tsx); this only lets a group that
 * holds nothing but a plugin's section be listed, and a plugin's setting be found. Off (no `plugins.runtime`):
 * nothing is read.
 */
import { useMemo } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { SettingsGroupId } from '../../api/contract/index.ts';
import { usePluginExtensions } from '../../app/plugins/use-plugins.ts';

export interface PluginSettingsEntry {
  readonly key: string;
  readonly group: SettingsGroupId;
  /** The plugin's own title (data, not copy). */
  readonly title: string;
}

const NONE: readonly PluginSettingsEntry[] = [];

function useLoadedPluginSettings(): readonly PluginSettingsEntry[] {
  const { settingsSections } = usePluginExtensions();
  return useMemo(
    () =>
      settingsSections.length === 0
        ? NONE
        : settingsSections.map((section) => ({ key: section.key, group: section.group, title: section.title })),
    [settingsSections],
  );
}

const useNoPluginSettings = (): readonly PluginSettingsEntry[] => NONE;

/** The loaded plugins' settings sections (empty where plugins do not run). */
export const usePluginSettingsEntries: () => readonly PluginSettingsEntry[] = CAPABILITIES.plugins.runtime
  ? useLoadedPluginSettings
  : useNoPluginSettings;
