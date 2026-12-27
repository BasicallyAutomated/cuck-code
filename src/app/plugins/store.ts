/**
 * The plugin host's state, shared by everything that shows or runs a contribution (the palette, the chat, the settings
 * dialog, the plugin host itself), as one small external store:
 *  - dev-mode plugins (loaded from files in dev builds; never persisted);
 *  - the open side panel;
 *  - which plugins need a running (headless) frame, and each one's connection once it runs;
 *  - the targets a plugin may reach through its bridge: the chat composer and the open conversation, registered by
 *    the chat while it is on screen (absent: the bridge answers that there is none).
 * No React state of its own, so a part of the app reads it without a provider (`usePluginStore`).
 */
import { useSyncExternalStore } from 'react';
import type { PluginConnection } from '@cuckcode/ui';
import type { LoadedPlugin } from './extensions.ts';

/** A dev-mode plugin: its manifest (validated) and its bundle, kept in memory. */
export interface DevPlugin {
  readonly plugin: LoadedPlugin;
  readonly source: string;
}

export interface OpenPanel {
  readonly pluginId: string;
  readonly panelId: string;
}

export interface PluginStoreState {
  readonly devPlugins: readonly DevPlugin[];
  readonly openPanel: OpenPanel | null;
  /** Plugins that need a running frame (something asked to invoke them). */
  readonly wanted: readonly string[];
}

/** How long a plugin may take to start before an invocation gives up. */
export const PLUGIN_START_TIMEOUT_MS = 20_000;

const INITIAL: PluginStoreState = { devPlugins: [], openPanel: null, wanted: [] };

let state: PluginStoreState = INITIAL;
const listeners = new Set<() => void>();
const connections = new Map<string, PluginConnection>();
const waiters = new Map<string, ((connection: PluginConnection) => void)[]>();
let composerTarget: ((text: string) => boolean) | null = null;
let conversationContext: (() => { readonly id: string; readonly title: string } | null) | null = null;
const devStorage = new Map<string, Map<string, string>>();

function update(next: Partial<PluginStoreState>): void {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

export function subscribePluginStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const pluginStoreSnapshot = (): PluginStoreState => state;

/** The store's state, re-rendering when it changes. */
export function usePluginStore(): PluginStoreState {
  return useSyncExternalStore(subscribePluginStore, pluginStoreSnapshot, pluginStoreSnapshot);
}

// ── dev mode ──

export function addDevPlugin(entry: DevPlugin): void {
  update({ devPlugins: [...state.devPlugins.filter((item) => item.plugin.id !== entry.plugin.id), entry] });
}

export function removeDevPlugin(pluginId: string): void {
  devStorage.delete(pluginId);
  update({ devPlugins: state.devPlugins.filter((item) => item.plugin.id !== pluginId) });
}

/** A dev plugin's storage (in memory, gone on reload). */
export function devStorageOf(pluginId: string): Map<string, string> {
  let entries = devStorage.get(pluginId);
  if (entries === undefined) {
    entries = new Map();
    devStorage.set(pluginId, entries);
  }
  return entries;
}

// ── panels ──

export function openPluginPanel(pluginId: string, panelId: string): void {
  update({ openPanel: { pluginId, panelId } });
}

export function closePluginPanel(): void {
  update({ openPanel: null });
}

// ── running plugins ──

/** The plugin's connection, starting its frame when needed. Rejects when it does not start in time. */
export function connectionFor(pluginId: string): Promise<PluginConnection> {
  const running = connections.get(pluginId);
  if (running !== undefined) return Promise.resolve(running);
  if (!state.wanted.includes(pluginId)) update({ wanted: [...state.wanted, pluginId] });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const list = waiters.get(pluginId) ?? [];
      waiters.set(
        pluginId,
        list.filter((entry) => entry !== settle),
      );
      reject(new Error('timeout'));
    }, PLUGIN_START_TIMEOUT_MS);
    const settle = (connection: PluginConnection): void => {
      clearTimeout(timer);
      resolve(connection);
    };
    waiters.set(pluginId, [...(waiters.get(pluginId) ?? []), settle]);
  });
}

/**
 * The plugin host reports a frame's connection (null: none right now — a frame remounting, as React's StrictMode
 * does in development, reports null then connects again). The frame stays mounted while the plugin is wanted.
 */
export function setPluginConnection(pluginId: string, connection: PluginConnection | null): void {
  if (connection === null) {
    connections.delete(pluginId);
    return;
  }
  connections.set(pluginId, connection);
  const list = waiters.get(pluginId) ?? [];
  waiters.delete(pluginId);
  for (const settle of list) settle(connection);
}

/** A plugin's frame stopped for good (it never started, or left its page): the next request starts a new one. */
export function stopPlugin(pluginId: string): void {
  connections.delete(pluginId);
  update({ wanted: state.wanted.filter((id) => id !== pluginId) });
}

// ── bridge targets ──

/** The chat registers its composer while on screen; returns the unregister. */
export function registerComposerTarget(insert: (text: string) => boolean): () => void {
  composerTarget = insert;
  return () => {
    if (composerTarget === insert) composerTarget = null;
  };
}

export const insertIntoComposer = (text: string): boolean => composerTarget?.(text) ?? false;

/** The chat registers the open conversation while one is on screen; returns the unregister. */
export function registerConversationContext(
  read: () => { readonly id: string; readonly title: string } | null,
): () => void {
  conversationContext = read;
  return () => {
    if (conversationContext === read) conversationContext = null;
  };
}

export const currentConversation = (): { readonly id: string; readonly title: string } | null =>
  conversationContext?.() ?? null;

/** Tests start from nothing. */
export function resetPluginStore(): void {
  state = INITIAL;
  connections.clear();
  waiters.clear();
  devStorage.clear();
  composerTarget = null;
  conversationContext = null;
  for (const listener of listeners) listener();
}
