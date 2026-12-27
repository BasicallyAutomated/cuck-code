/**
 * One plugin, running in the apps sandbox through the library's PluginFrame, with this app's bridge handlers and its
 * bundle (the plugins API's, or a dev-mode plugin's in memory). With `view` it draws a declared panel or settings
 * section; without, it runs out of sight and reports its connection to the store, so contributions can be invoked.
 */
import { useQuery } from '@tanstack/react-query';
import type { CopyText } from '../../copy/index.ts';
import { PluginFrame, Spinner } from '@cuckcode/ui';
import { APP_RUNTIME_URL } from '../apps/code-bridge.ts';
import { useServices } from '../services.ts';
import { usePluginHandlers } from './bridge.ts';
import type { LoadedPlugin } from './extensions.ts';
import { pluginBundleQuery } from './queries.ts';
import { setPluginConnection, stopPlugin, usePluginStore } from './store.ts';

/** The plugin's bundle: null while it loads (or when it failed to). */
function usePluginSource(plugin: LoadedPlugin): string | null {
  const { api } = useServices();
  const { devPlugins } = usePluginStore();
  const dev = plugin.origin === 'dev';
  const bundle = useQuery({ ...pluginBundleQuery(api, plugin.id, plugin.manifest.version), enabled: !dev });
  if (dev) return devPlugins.find((entry) => entry.plugin.id === plugin.id)?.source ?? null;
  return bundle.data?.source ?? null;
}

export interface PluginViewProps {
  readonly plugin: LoadedPlugin;
  readonly title: CopyText;
  readonly view?: { readonly kind: 'panel' | 'settings'; readonly id: string };
}

export function PluginView({ plugin, title, view }: PluginViewProps) {
  const source = usePluginSource(plugin);
  const handlers = usePluginHandlers(plugin);
  if (source === null) return view === undefined ? null : <Spinner label={title} />;
  return (
    <PluginFrame
      manifest={plugin.manifest}
      source={source}
      handlers={handlers}
      title={title}
      runtimeUrl={APP_RUNTIME_URL}
      {...(view === undefined
        ? {
            onConnect: (connection) => {
              setPluginConnection(plugin.id, connection);
            },
            onError: () => {
              stopPlugin(plugin.id);
            },
          }
        : { view })}
    />
  );
}
