/**
 * The plugin runtime's server state: the installed plugins and each one's bundle. Shared by the plugin host, the parts
 * that show contributions and the Integrations tab's Plugins view (which changes them), so keys cannot drift apart.
 */
import { queryOptions } from '@tanstack/react-query';
import type { ApiClient } from '../../api/index.ts';
import type { Id } from '../../api/contract/index.ts';

export const PLUGIN_KEYS = {
  all: ['plugins'] as const,
  installed: ['plugins', 'installed'] as const,
  bundle: (pluginId: Id, version: string) => ['plugins', 'bundle', pluginId, version] as const,
} as const;

export function installedPluginsQuery(api: ApiClient) {
  return queryOptions({
    queryKey: PLUGIN_KEYS.installed,
    queryFn: ({ signal }) => api.listPlugins({ signal }),
    // The list changes when the person installs or toggles one (their own mutations refresh it).
    staleTime: 5 * 60_000,
  });
}

/** A plugin's code, per version: it never changes under the same version. */
export function pluginBundleQuery(api: ApiClient, pluginId: Id, version: string) {
  return queryOptions({
    queryKey: PLUGIN_KEYS.bundle(pluginId, version),
    queryFn: ({ signal }) => api.getPluginBundle(pluginId, { signal }),
    staleTime: Infinity,
  });
}
