/**
 * The app's half of the plugin bridge for one plugin: what PluginFrame may call AFTER it checked the manifest's
 * permission. Storage goes to the plugins API (an installed plugin) or stays in memory (a dev-mode one); a notice is a
 * toast naming the plugin; a panel opens beside the page; the composer and the conversation are the chat's, when it
 * is on screen. The server checks storage again (docs/recipes/write-a-plugin.md).
 */
import { useMemo } from 'react';
import { t } from '../../copy/index.ts';
import { useToast, type PluginBridgeHandlers } from '@cuckcode/ui';
import { useServices } from '../services.ts';
import type { LoadedPlugin } from './extensions.ts';
import { currentConversation, devStorageOf, insertIntoComposer, openPluginPanel } from './store.ts';

export function usePluginHandlers(plugin: LoadedPlugin): PluginBridgeHandlers {
  const { api } = useServices();
  const toast = useToast();
  return useMemo<PluginBridgeHandlers>(() => {
    const { id } = plugin;
    const name = plugin.manifest.name;
    const shared = {
      notify: (text: string) => {
        toast.show({ title: t('plugins.notice', { plugin: name }), description: t('plugins.data', { value: text }) });
      },
      openPanel: (panelId: string) => {
        openPluginPanel(id, panelId);
      },
      insertIntoComposer: (text: string) => Promise.resolve(insertIntoComposer(text)),
      conversation: currentConversation,
    };
    if (plugin.origin === 'dev') {
      const entries = devStorageOf(id);
      return {
        ...shared,
        storageGet: (key) => Promise.resolve(entries.get(key) ?? null),
        storageSet: (key, value) => {
          entries.set(key, value);
          return Promise.resolve();
        },
        storageRemove: (key) => {
          entries.delete(key);
          return Promise.resolve();
        },
        storageKeys: () => Promise.resolve([...entries.keys()]),
      };
    }
    return {
      ...shared,
      storageGet: async (key) => {
        const { entries } = await api.getPluginStorage(id);
        return Object.hasOwn(entries, key) ? (entries[key] ?? null) : null;
      },
      storageSet: async (key, value) => {
        await api.setPluginStorageItem(id, { key, value });
      },
      storageRemove: async (key) => {
        await api.setPluginStorageItem(id, { key, value: null });
      },
      storageKeys: async () => Object.keys((await api.getPluginStorage(id)).entries),
    };
  }, [api, toast, plugin]);
}
