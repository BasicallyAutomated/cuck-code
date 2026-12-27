/**
 * Settings › Projects & data › Memory (capability `agents.memory`), against the in-process MockBackend: how much is
 * remembered (one count from the engine's /v1/memory/items, never the notes themselves: their list is the Memory
 * module's), the switch that turns memory off (at once), and the link to the Memory module wherever
 * config/workbench.ts places it (none while it is itself a settings section or does not ship). Listing, editing and
 * forgetting notes is the shared list's own (tests/unit/memory/screens.test.tsx).
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type { SaveFileRequest } from '../../../../src/platform/types.ts';
import { t } from '../../../../src/copy/index.ts';
import { feature } from '../../../../src/features/agents/feature.ts';
import { AGENT_MODULES } from '../../../../src/features/agents/modules.ts';
import { manageMemoryPath } from '../../../../src/features/agents/settings/memory-link.ts';
import { MemorySection } from '../../../../src/features/agents/settings/MemorySection.tsx';
import { createFakePlatform, createTestServices, TestProviders } from '../../shell/harness.tsx';
import { placeAll } from '../../workbench/support.ts';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    agents: { personalization: true, memory: true },
  }),
);

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderSection(
  saveFile?: (file: SaveFileRequest) => Promise<boolean>,
  before?: (handle: ApiClientHandle) => void,
) {
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  before?.(handle);
  const platform = createFakePlatform(saveFile === undefined ? {} : { saveFile });
  const services = createTestServices({ api: handle.client, apiHandle: handle, platform });
  const router = createMemoryRouter([{ path: '*', element: <MemorySection /> }], {
    initialEntries: ['/chat?settings'],
  });
  render(
    <TestProviders services={services}>
      <RouterProvider router={router} />
    </TestProviders>,
  );
  return { handle };
}

const AGENTS = [{ owner: 'agents' as const, modules: AGENT_MODULES }];

describe('Settings › Projects & data › Memory', () => {
  it('is a settings section of the agents feature while memory ships', () => {
    expect(feature.settingsSections?.map((section) => section.id)).toContain('agents-memory');
  });

  it('says how much is remembered without listing it, and turns memory off at once', async () => {
    const user = userEvent.setup();
    const asked: unknown[] = [];
    const { handle } = renderSection(undefined, (made) => {
      const list = made.client.listSharedMemories.bind(made.client);
      vi.spyOn(made.client, 'listSharedMemories').mockImplementation((query, options) => {
        asked.push(query);
        return list(query, options);
      });
    });
    const update = vi.spyOn(handle.client, 'updatePersonalization');
    expect(await screen.findByText(/waiting for review/)).toBeVisible();
    // One small page for its counts; no note is drawn here.
    expect(asked).toEqual([{ limit: 1 }]);
    expect(screen.queryByText('Prefers short answers with the command first.')).toBeNull();
    expect(screen.getByRole('link', { name: t('settings.memory.manage') })).toBeVisible();
    const memory = await screen.findByRole('switch', { name: t('agents.personalization.memory.label') });
    expect(memory).toBeChecked();
    await user.click(memory);
    await waitFor(() => {
      expect(update).toHaveBeenCalledWith({ useMemory: false });
    });
  });

  it('never asks the legacy /v1/memories list, which the engine does not serve (shakeout item 4)', async () => {
    const { handle } = renderSection();
    const legacy = vi.spyOn(handle.client, 'listMemories');
    await screen.findByText(/waiting for review/);
    expect(legacy).not.toHaveBeenCalled();
  });

  it('links to the Memory module wherever it lives, never to itself or to nothing', () => {
    expect(manageMemoryPath(placeAll(AGENTS, 'lab'))).toBe('/lab/memory');
    expect(manageMemoryPath(placeAll(AGENTS, 'owner'))).toBe('/agents?view=memory');
    expect(manageMemoryPath(placeAll(AGENTS, 'tab'))).toBe('/memory');
    expect(manageMemoryPath(placeAll(AGENTS, 'admin'))).toBe('/admin?section=memory');
    expect(manageMemoryPath(placeAll(AGENTS, 'settings'))).toBeNull();
    expect(manageMemoryPath(placeAll(AGENTS, 'lab', { memory: 'off' }))).toBeNull();
  });
});
