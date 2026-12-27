/**
 * The dependency watch's mock fragment: serves src/mocks/dependency-watch.mock.ts and keeps the switch, so the tab
 * reads it back: off clears the schedule (the offers stay), on brings it back with the cron asked for, and a check
 * now stamps the last run.
 */
import type { CodeDependencyWatch, dependencyWatchApi } from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import { createDependencyWatchMocks } from '../../../mocks/dependency-watch.mock.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createDependencyWatchMock: MockFeature<typeof dependencyWatchApi> = (mock) => {
  const data = mock.data.endpoints;
  const changed = new Map<string, CodeDependencyWatch>();
  const current = (projectId: string, mode: 'serve' | 'empty'): CodeDependencyWatch =>
    changed.get(projectId) ?? {
      ...(mode === 'empty' ? data.getCodeDependencyWatch.empty : data.getCodeDependencyWatch.populated),
      projectId,
    };
  const keep = (view: CodeDependencyWatch): CodeDependencyWatch => {
    changed.set(view.projectId, view);
    return view;
  };
  return {
    getCodeDependencyWatch: ({ path }, ctx) =>
      mock.query('getCodeDependencyWatch', path.projectId, null, ctx, data.getCodeDependencyWatch, (mode) => {
        mock.code?.requireProject(path.projectId);
        return current(path.projectId, mode);
      }),
    setCodeDependencyWatch: ({ path, body }, ctx) =>
      mock.mutation('setCodeDependencyWatch', null, ctx, data.setCodeDependencyWatch, () => {
        mock.code?.requireProject(path.projectId);
        const view = current(path.projectId, 'serve');
        return keep(
          body.on
            ? { ...view, scheduleId: view.scheduleId ?? mock.newId(), cron: body.cron ?? view.cron ?? '0 6 * * *' }
            : { ...view, scheduleId: null, cron: null },
        );
      }),
    runCodeDependencyWatch: ({ path }, ctx) =>
      mock.mutation('runCodeDependencyWatch', null, ctx, data.runCodeDependencyWatch, () => {
        mock.code?.requireProject(path.projectId);
        return keep({ ...current(path.projectId, 'serve'), lastRunAt: mock.iso() });
      }),
    // @gen:handlers
  };
};

/** The dependency watch's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const dependencyWatchMockFragment: MockFragment<typeof dependencyWatchApi> = {
  needs: [codeApi],
  data: createDependencyWatchMocks,
  handlers: createDependencyWatchMock,
};
