/**
 * `allCodeProjects` (src/app/code/projects.ts) reads every page of the project list, each project once
 * (./all-projects.test.tsx: the list, with the oldest project in its folder).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_PAGE_LIMIT } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { allCodeProjects } from '../../../../src/app/code/projects.ts';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';

const handles: ApiClientHandle[] = [];
afterEach(() => {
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

describe('allCodeProjects', () => {
  it('reads every page, the oldest project included, each once', async () => {
    const handle = mockApi();
    const { oldestId, total } = await manyProjects(handle);
    const all = await allCodeProjects(handle.client);
    expect(all.data.length).toBe(total);
    expect(new Set(all.data.map((project) => project.id)).size).toBe(total);
    expect(all.data.some((project) => project.id === oldestId)).toBe(true);
  });
});
