/**
 * `CAPABILITIES.plugins.runtime` off: no plugin request, no contribution anywhere (message actions, the palette, the
 * settings sections), and the chat's composer and conversation hooks do nothing. (One chat step 17, owner-approved:
 * the Chat tab's own message-items hook went with its old assistant rows; a chat's message actions are the one chat's,
 * src/app/chat-surface/actions/more-items.tsx.)
 */
import { cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { PLUGINS_RUN, usePluginExtensions } from '../../../src/app/plugins/index.ts';
import { pluginStoreSnapshot } from '../../../src/app/plugins/store.ts';
import { usePluginPaletteCommands } from '../../../src/app/shell/command-palette/plugin-commands.ts';
import { createTestServices, TestProviders } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { plugins: { runtime: false } }),
);

const handles: ApiClientHandle[] = [];

afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

describe('plugins off', () => {
  it('requests nothing and contributes nothing', async () => {
    const handle = createInProcessApiClient({
      scenario: { global: 'populated', endpoints: {} },
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    handles.push(handle);
    const services = createTestServices({ api: handle.client, apiHandle: handle });
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <TestProviders services={services}>{children}</TestProviders>
    );
    const { result } = renderHook(
      () => ({
        extensions: usePluginExtensions(),
        palette: usePluginPaletteCommands(),
      }),
      { wrapper },
    );
    expect(PLUGINS_RUN).toBe(false);
    expect(result.current.extensions.messageActions).toEqual([]);
    expect(result.current.palette).toEqual([]);
    expect(pluginStoreSnapshot().wanted).toEqual([]);
    const log = await handle.requestLog();
    expect(log.filter((entry) => entry.endpoint === 'listPlugins' || entry.endpoint === 'getPluginBundle')).toEqual([]);
  });
});
