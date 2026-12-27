/**
 * The ⌘K palette finds code projects by name and opens one (the code feature's manifest `search`; it found
 * conversations only, overnight 2026-11-19).
 */
import { describe, expect, it, vi } from 'vitest';
import { feature } from '../../../../src/features/code/feature.ts';
import { createFakeApi } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { code: { enabled: true } }),
);

describe('the palette’s code projects source', () => {
  it('finds a project by its name and opens it; a word nothing holds finds nothing', async () => {
    const api = createFakeApi({
      listCodeProjects: () =>
        Promise.resolve({
          data: [
            { id: 'p1', name: 'night-sample', description: '', branch: 'main' } as never,
            { id: 'p2', name: 'other', description: '', branch: null } as never,
          ],
          prevCursor: null,
          nextCursor: null,
        }),
    });
    const signal = new AbortController().signal;
    const projects = feature.search?.[0];
    expect(projects?.id).toBe('code.projects');
    const found = await projects?.search('night', signal, api);
    expect(found?.map((result) => [result.id, result.hint])).toEqual([['p1', 'main']]);
    expect(found?.[0]?.action).toEqual({ kind: 'navigate', to: '/code?project=p1' });
    // Negative control.
    expect(await projects?.search('zebra', signal, api)).toEqual([]);
  });
});
