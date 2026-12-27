/**
 * The plugin runtime with `plugins.runtime` on (jsdom, so no frame runs: the browser suite in packages/ui/src/Plugins runs real
 * ones): installed, enabled plugins load and contribute — message actions for the chat's More menu, commands for the
 * palette — and running one asks the plugin host for that plugin's frame; a plugin turned off contributes nothing; a
 * dev plugin joins without a request.
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { addDevPlugin, usePluginExtensions, usePluginMessageActions } from '../../../src/app/plugins/index.ts';
import { pluginStoreSnapshot, resetPluginStore } from '../../../src/app/plugins/store.ts';
import { usePluginPaletteCommands } from '../../../src/app/shell/command-palette/plugin-commands.ts';
import { WORD_COUNT_MANIFEST } from '../../../src/mocks/integrations.mock.ts';
import { createTestServices, TestProviders } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { plugins: { runtime: true } }),
);

const handles: ApiClientHandle[] = [];

afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
  resetPluginStore();
});

function wrapper() {
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  return {
    handle,
    Wrapper: ({ children }: { readonly children: ReactNode }) => (
      <TestProviders services={services}>{children}</TestProviders>
    ),
  };
}

describe('the plugin runtime', () => {
  it('loads the installed plugins and derives their contributions', async () => {
    const { Wrapper, handle } = wrapper();
    const { result } = renderHook(() => usePluginExtensions(), { wrapper: Wrapper });
    await waitFor(() => {
      expect(result.current.messageActions.map((action) => action.key)).toEqual(['sample.word-count:count-words']);
    });
    expect(result.current.commands.map((command) => command.key)).toEqual(['sample.quick-note:open-note']);
    expect((await handle.requestLog()).map((entry) => entry.endpoint)).toContain('listPlugins');
  });

  it('a message gets its plugin actions; choosing one starts that plugin', async () => {
    const { Wrapper } = wrapper();
    const message = { id: 'm1', role: 'assistant' as const, text: 'Hello there' };
    const { result } = renderHook(() => usePluginMessageActions(message), { wrapper: Wrapper });
    await waitFor(() => {
      expect(result.current).toHaveLength(1);
    });
    const [item] = result.current;
    expect(item).toMatchObject({ id: 'plugin:sample.word-count:count-words', icon: 'wordCount' });
    act(() => {
      if (item !== undefined && 'onSelect' in item) item.onSelect();
    });
    expect(pluginStoreSnapshot().wanted).toEqual(['sample.word-count']);
  });

  it('the palette lists plugin commands', async () => {
    const { Wrapper } = wrapper();
    const { result } = renderHook(() => usePluginPaletteCommands(), { wrapper: Wrapper });
    await waitFor(() => {
      expect(result.current.map((command) => command.id)).toEqual(['plugin:sample.quick-note:open-note']);
    });
    expect(result.current[0]?.keywords).toEqual(['Quick', 'note']);
  });

  it('a plugin turned off contributes nothing; a dev plugin joins without a request', async () => {
    const { Wrapper, handle } = wrapper();
    await handle.client.updatePlugin(WORD_COUNT_MANIFEST.id, { enabled: false });
    const { result } = renderHook(() => usePluginExtensions(), { wrapper: Wrapper });
    await waitFor(() => {
      expect(result.current.commands).toHaveLength(1);
    });
    expect(result.current.messageActions).toEqual([]);
    act(() => {
      addDevPlugin({
        plugin: { id: 'dev.count', manifest: { ...WORD_COUNT_MANIFEST, id: 'dev.count' }, origin: 'dev' },
        source: '',
      });
    });
    expect(result.current.messageActions.map((action) => action.pluginId)).toEqual(['dev.count']);
  });
});
