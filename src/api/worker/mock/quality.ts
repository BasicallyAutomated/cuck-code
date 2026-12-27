/**
 * Round two's quality switches' mock fragment: serves src/mocks/quality.mock.ts and keeps each change per project, so
 * the view reads it back: a value marks the switch the project's own, null puts it back to its default.
 */
import type { CodeProjectQuality, qualityApi } from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import { createQualityMocks } from '../../../mocks/quality.mock.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createQualityMock: MockFeature<typeof qualityApi> = (mock) => {
  const data = mock.data.endpoints;
  const changed = new Map<string, CodeProjectQuality>();
  const current = (projectId: string, mode: 'serve' | 'empty'): CodeProjectQuality => {
    mock.code?.requireProject(projectId);
    return (
      changed.get(projectId) ??
      (mode === 'empty'
        ? { ...data.getCodeProjectQuality.empty, projectId }
        : { ...data.getCodeProjectQuality.populated, projectId })
    );
  };
  return {
    getCodeProjectQuality: ({ path }, ctx) =>
      mock.query('getCodeProjectQuality', path.projectId, null, ctx, data.getCodeProjectQuality, (mode) =>
        current(path.projectId, mode),
      ),
    setCodeProjectQuality: ({ path, body }, ctx) =>
      mock.mutation('setCodeProjectQuality', null, ctx, data.setCodeProjectQuality, () => {
        const view = current(path.projectId, 'serve');
        const next: CodeProjectQuality = {
          ...view,
          switches: view.switches.map((entry) => {
            const value = body.switches[entry.key];
            if (value === undefined) return entry;
            return value === null
              ? { ...entry, on: entry.defaultOn, from: 'default' }
              : { ...entry, on: value, from: 'project' };
          }),
          updatedAt: mock.iso(),
        };
        changed.set(path.projectId, next);
        return next;
      }),
    // @gen:handlers
  };
};

/** The quality switches' fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const qualityMockFragment: MockFragment<typeof qualityApi> = {
  needs: [codeApi],
  data: createQualityMocks,
  handlers: createQualityMock,
};
