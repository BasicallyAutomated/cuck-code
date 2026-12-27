/**
 * The plugin host's store: asking for a plugin wants its frame and waits for its connection; a frame that remounts
 * (React's StrictMode does it in development) reports no connection and then connects again without losing its place;
 * a frame that stops for good is dropped, so the next request starts a new one.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { PluginConnection } from '@cuckcode/ui';
import {
  connectionFor,
  pluginStoreSnapshot,
  resetPluginStore,
  setPluginConnection,
  stopPlugin,
} from '../../../src/app/plugins/store.ts';

afterEach(() => {
  resetPluginStore();
});

const connection: PluginConnection = { invoke: () => Promise.resolve('ran') };

describe('the plugin store', () => {
  it('a request wants the frame and resolves once it connects', async () => {
    const pending = connectionFor('a.plugin');
    expect(pluginStoreSnapshot().wanted).toEqual(['a.plugin']);
    setPluginConnection('a.plugin', connection);
    await expect(pending).resolves.toBe(connection);
    await expect(connectionFor('a.plugin')).resolves.toBe(connection);
  });

  it('a remounting frame keeps its place; a stopped one is dropped', async () => {
    const pending = connectionFor('a.plugin');
    setPluginConnection('a.plugin', null);
    expect(pluginStoreSnapshot().wanted).toEqual(['a.plugin']);
    setPluginConnection('a.plugin', connection);
    await expect(pending).resolves.toBe(connection);
    stopPlugin('a.plugin');
    expect(pluginStoreSnapshot().wanted).toEqual([]);
  });
});
