/**
 * The plugin host (capability `plugins.runtime`, mounted once by the shell): a headless frame for each plugin something
 * asked to run (started on first use, kept while the app is open), the open side panel beside the page (a non-modal
 * Sheet, so the page stays usable), and the catalog events the loaded plugins subscribed to, forwarded as they happen.
 */
import { useEffect, useRef } from 'react';
import { t } from '../../copy/index.ts';
import { Sheet } from '@cuckcode/ui';
import { useServices } from '../services.ts';
import { pluginEventOf, receivesEvent } from './events.ts';
import type { LoadedPlugin } from './extensions.ts';
import { PluginView } from './PluginView.tsx';
import { invokePlugin } from './run.ts';
import { closePluginPanel, usePluginStore } from './store.ts';
import { useLoadedPlugins } from './use-plugins.ts';

/** How many delivered envelope ids the host remembers, so a repeat of one event is not forwarded twice. */
const SEEN_LIMIT = 200;

/**
 * Forwards the catalog events (./events.ts) to the loaded plugins that list them and hold their permission
 * (failures stay quiet).
 */
function usePluginEvents(plugins: readonly LoadedPlugin[]): void {
  const { api } = useServices();
  const latest = useRef(plugins);
  useEffect(() => {
    latest.current = plugins;
  });
  useEffect(() => {
    const seen: string[] = [];
    return api.subscribe((event) => {
      const envelope = pluginEventOf(event, new Date().toISOString());
      if (envelope === null || seen.includes(envelope.id)) return;
      seen.push(envelope.id);
      if (seen.length > SEEN_LIMIT) seen.shift();
      for (const plugin of latest.current) {
        if (!receivesEvent(plugin.manifest, envelope.type)) continue;
        void invokePlugin(plugin.id, 'event', envelope.type, envelope).catch(() => undefined);
      }
    });
  }, [api]);
}

export function PluginHost() {
  const plugins = useLoadedPlugins();
  const { wanted, openPanel } = usePluginStore();
  usePluginEvents(plugins);
  const panelPlugin = openPanel === null ? undefined : plugins.find((plugin) => plugin.id === openPanel.pluginId);
  const panel =
    openPanel === null || panelPlugin === undefined
      ? undefined
      : panelPlugin.manifest.contributes.panels?.find((entry) => entry.id === openPanel.panelId);
  return (
    <>
      {plugins
        .filter((plugin) => wanted.includes(plugin.id))
        .map((plugin) => (
          <PluginView key={plugin.id} plugin={plugin} title={t('plugins.data', { value: plugin.manifest.name })} />
        ))}
      {panelPlugin === undefined || panel === undefined ? null : (
        <Sheet
          open
          modal={false}
          edge="end"
          onOpenChange={(open) => {
            if (!open) closePluginPanel();
          }}
          title={
            panel.title === panelPlugin.manifest.name
              ? t('plugins.data', { value: panel.title })
              : t('plugins.panelTitle', { panel: panel.title, plugin: panelPlugin.manifest.name })
          }
        >
          <PluginView
            key={`${panelPlugin.id}:${panel.id}`}
            plugin={panelPlugin}
            title={t('plugins.data', { value: panel.title })}
            view={{ kind: 'panel', id: panel.id }}
          />
        </Sheet>
      )}
    </>
  );
}
