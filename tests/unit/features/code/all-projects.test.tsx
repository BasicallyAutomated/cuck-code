/**
 * Every project list loads ALL of the person's projects, page after page (2026-12-01: the picker loaded only the
 * newest 50; after an import of 59 the nine oldest, AutoHUB and Cuck Code among them, were missing from the list and
 * from their folders). With more than one page of projects, the oldest still shows, in its folder.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_PAGE_LIMIT } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { ProjectList } from '../../../../src/features/code/views/ProjectList.tsx';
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

/** More projects than one page holds, made after `Oldest`, which is filed in a folder. */
async function manyProjects(handle: ApiClientHandle): Promise<{ readonly oldestId: string; readonly total: number }> {
  const api = handle.client;
  const oldest = await api.createCodeProject({ name: 'Oldest', source: { kind: 'empty' } });
  await api.createCodeProjectGroup({ name: 'Archive', projectIds: [oldest.id] });
  for (let i = 0; i < MAX_PAGE_LIMIT + 5; i += 1)
    await api.createCodeProject({ name: `Newer ${String(i)}`, source: { kind: 'empty' } });
  const first = await api.listCodeProjects({ limit: MAX_PAGE_LIMIT });
  expect(first.data.length).toBe(MAX_PAGE_LIMIT);
  expect(first.data.some((project) => project.id === oldest.id)).toBe(false);
  let total = first.data.length;
  for (let page = first; page.prevCursor !== null;) {
    page = await api.listCodeProjects({ limit: MAX_PAGE_LIMIT, before: page.prevCursor });
    total += page.data.length;
  }
  return { oldestId: oldest.id, total };
}

describe('every project list loads all the projects', () => {
  it('shows the oldest project in its folder when there is more than a page of them', async () => {
    const handle = mockApi();
    await manyProjects(handle);
    renderRoutes([{ path: '/code', element: <ProjectList /> }], {
      services: createTestServices({ api: handle.client, apiHandle: handle }),
      initialEntries: ['/code'],
    });
    fireEvent.click(await screen.findByRole('button', { name: t('code.folders.open', { name: 'Archive' }) }));
    const inside = await screen.findByRole('list', { name: 'Archive' });
    await waitFor(() => {
      expect(
        within(inside)
          .getAllByRole('heading', { level: 3 })
          .map((heading) => heading.textContent),
      ).toContain('Oldest');
    });
  });
});
