/**
 * The plugins the app runs and what they contribute (capability `plugins.runtime`): the installed, enabled plugins
 * whose manifest still validates, then dev-mode plugins (which replace an installed one of the same id). Off, or in a
 * build that cannot run sandboxed code: nothing is requested and nothing is contributed.
 */
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { validatePluginManifest } from '../../api/contract/index.ts';
import { sandboxAvailable } from '@cuckcode/ui';
import { APP_RUNTIME_URL } from '../apps/code-bridge.ts';
import { useServices } from '../services.ts';
import { deriveExtensions, EMPTY_REGISTRY, type ExtensionRegistry, type LoadedPlugin } from './extensions.ts';
import { installedPluginsQuery } from './queries.ts';
import { usePluginStore } from './store.ts';

/** Whether this build can run plugins at all (the switch, and a sandbox that can start here). */
export const PLUGINS_RUN: boolean = CAPABILITIES.plugins.runtime && sandboxAvailable(APP_RUNTIME_URL);

export function useLoadedPlugins(): readonly LoadedPlugin[] {
  const { api } = useServices();
  const installed = useQuery({ ...installedPluginsQuery(api), enabled: PLUGINS_RUN });
  const { devPlugins } = usePluginStore();
  const data = installed.data;
  return useMemo(() => {
    if (!PLUGINS_RUN) return [];
    const dev = devPlugins.map((entry) => entry.plugin);
    const devIds = new Set(dev.map((plugin) => plugin.id));
    const fromServer = (data?.plugins ?? [])
      .filter((plugin) => plugin.enabled && !devIds.has(plugin.id) && validatePluginManifest(plugin.manifest).ok)
      .map((plugin): LoadedPlugin => ({ id: plugin.id, manifest: plugin.manifest, origin: 'installed' }));
    return [...fromServer, ...dev];
  }, [data, devPlugins]);
}

/** Every contribution of the loaded plugins (the extension-point registry). */
export function usePluginExtensions(): ExtensionRegistry {
  const plugins = useLoadedPlugins();
  return useMemo(() => (plugins.length === 0 ? EMPTY_REGISTRY : deriveExtensions(plugins)), [plugins]);
}
