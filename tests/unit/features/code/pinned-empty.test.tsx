/**
 * The Code home's Pinned section with nothing pinned (the accounts walks: under "Nothing pinned yet" the page's spot
 * illustration drew an empty tray, which read as a grey placeholder bar). The section is part of the home, not the
 * page, so its empty state is the quiet one (10-patterns › Empty states: a section or panel takes an icon): the pin on
 * its small tile, the title and what pins do, and no illustration. The section and its heading stay: they say where
 * pins will go. Once something is pinned the list replaces it.
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { PinnedSection } from '../../../../src/features/code/views/sessions/PinnedSection.tsx';
import { SAMPLE_PROJECT, SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { createTestServices, renderRoutes } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function mockApi(): ApiClientHandle {
  const handle = createInProcessApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  return handle;
}

const open = (handle: ApiClientHandle) =>
  renderRoutes([{ path: '/code', element: <PinnedSection /> }], {
    services: createTestServices({ api: handle.client, apiHandle: handle }),
    initialEntries: ['/code'],
  });

describe('the Pinned section with nothing pinned', () => {
  it('is the quiet empty state: the pin on its tile, the title and what pins do, no illustration', async () => {
    const view = open(mockApi());
    const title = await screen.findByText(t('code.pinned.empty'));
    expect(screen.getByRole('heading', { level: 2, name: t('code.pinned.title') })).toBeInTheDocument();
    expect(screen.getByText(t('code.pinned.intro'))).toBeInTheDocument();
    const state = title.parentElement;
    if (state === null) throw new Error('no empty state');
    expect(state.querySelector('[data-ui="icon"][data-icon="pin"]')).not.toBeNull();
    expect(view.container.querySelector('[data-ui="illustration"]')).toBeNull();
  });

  it('gives way to the list once something is pinned', async () => {
    const handle = mockApi();
    const view = open(handle);
    await screen.findByText(t('code.pinned.empty'));
    view.unmount();
    await handle.client.setCodePin({ kind: 'project', targetId: SAMPLE_PROJECT_ID, pinned: true });
    open(handle);
    expect(await screen.findByText(SAMPLE_PROJECT.name)).toBeInTheDocument();
    expect(screen.queryByText(t('code.pinned.empty'))).toBeNull();
    expect(screen.queryByText(t('code.pinned.intro'))).toBeNull();
  });
});
