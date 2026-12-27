/**
 * The plugin runtime's public surface (capability `plugins.runtime`): what the shell, the chat, the settings dialog
 * and the Integrations tab use. Plugins plug into the app only through the extension points derived here from their
 * manifests (./extensions.ts); their code runs only in the apps sandbox (the library's PluginFrame), mounted by the
 * plugin host (./PluginHost.tsx). docs/architecture/agents-documents-apps-plugins.md › Plugins;
 * docs/recipes/write-a-plugin.md.
 */
import { useMemo } from 'react';
import { t } from '../../copy/index.ts';
import type { MenuItemSpec } from '@cuckcode/ui';
import type { PluginMessageRef } from './message.ts';
import { useRunContribution } from './run.ts';
import { usePluginExtensions } from './use-plugins.ts';

export {
  deriveExtensions,
  EMPTY_REGISTRY,
  PLUGIN_ICON_NAMES,
  qualifiedToolName,
  type CommandExtension,
  type ExtensionRegistry,
  type LoadedPlugin,
  type MessageActionExtension,
  type PanelExtension,
  type PluginOrigin,
  type SettingsSectionExtension,
  type ToolExtension,
} from './extensions.ts';
export type { PluginMessageRef } from './message.ts';
export { installedPluginsQuery, PLUGIN_KEYS, pluginBundleQuery } from './queries.ts';
export { invokePlugin, useRunContribution, type RunnableContribution } from './run.ts';
export {
  addDevPlugin,
  closePluginPanel,
  openPluginPanel,
  registerComposerTarget,
  registerConversationContext,
  removeDevPlugin,
  usePluginStore,
  type DevPlugin,
} from './store.ts';
export { PLUGINS_RUN, useLoadedPlugins, usePluginExtensions } from './use-plugins.ts';

/** The plugins' entries for one message's More menu (each runs its plugin's handler with the message). */
export function usePluginMessageActions(message: PluginMessageRef): readonly MenuItemSpec[] {
  const { messageActions } = usePluginExtensions();
  const run = useRunContribution();
  return useMemo(
    () =>
      messageActions
        .filter((action) => action.roles.includes(message.role))
        .map((action) => ({
          id: `plugin:${action.key}`,
          label: t('plugins.data', { value: action.title }),
          icon: action.icon,
          onSelect: () => {
            run(action, 'messageAction', { message });
          },
        })),
    [messageActions, message, run],
  );
}
