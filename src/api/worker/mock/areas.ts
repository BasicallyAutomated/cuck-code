/**
 * A project's areas' mock fragment: serves src/mocks/areas.mock.ts and keeps each change, so the list reads it back.
 * Only the code mock's sample project exists (any other id is `not_found`, as on the server).
 */
import type { ProjectArea, ProjectAreaStatus, areasApi } from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import { AREA_ERRORS, AREA_ID_PREFIX, createAreasMocks } from '../../../mocks/areas.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createAreasMock: MockFeature<typeof areasApi> = (mock) => {
  const data = mock.data.endpoints;
  const lists = new Map<string, readonly ProjectArea[]>();
  const areasOf = (projectId: string, mode: 'serve' | 'empty' = 'serve'): readonly ProjectArea[] => {
    mock.code?.requireProject(projectId);
    return (
      lists.get(projectId) ??
      (mode === 'empty' ? data.listCodeProjectAreas.empty : data.listCodeProjectAreas.populated).areas
    );
  };
  const answer = (projectId: string, areas: readonly ProjectArea[]) => ({
    ...data.listCodeProjectAreas.populated,
    projectId,
    areas,
  });
  const change = (projectId: string, areaId: string, patch: Partial<ProjectArea>): ProjectArea => {
    const before = areasOf(projectId);
    const found = before.find((area) => area.id === areaId);
    if (found === undefined) throw new ApiFailure(AREA_ERRORS.notFound.error);
    const next = { ...found, ...patch };
    lists.set(
      projectId,
      before.map((area) => (area.id === areaId ? next : area)),
    );
    return next;
  };
  return {
    listCodeProjectAreas: ({ path }, ctx) =>
      mock.query('listCodeProjectAreas', path.projectId, null, ctx, data.listCodeProjectAreas, (mode) =>
        answer(path.projectId, areasOf(path.projectId, mode)),
      ),
    detectCodeProjectAreas: ({ path }, ctx) =>
      mock.mutation('detectCodeProjectAreas', null, ctx, data.detectCodeProjectAreas, () =>
        answer(path.projectId, areasOf(path.projectId)),
      ),
    addCodeProjectArea: ({ path, body }, ctx) =>
      mock.mutation('addCodeProjectArea', null, ctx, data.addCodeProjectArea, () => {
        const before = areasOf(path.projectId);
        const area: ProjectArea = {
          id: `${AREA_ID_PREFIX}${body.path.replace(/[^a-z0-9]+/gi, '-')}`,
          projectId: path.projectId,
          path: body.path,
          name: body.name ?? body.path.slice(body.path.lastIndexOf('/') + 1),
          kind: body.kind ?? 'other',
          status: 'confirmed',
          source: 'manual',
          promotedProjectId: null,
          createdAt: mock.iso(),
        };
        lists.set(
          path.projectId,
          [...before.filter((a) => a.path !== body.path), area].sort((a, b) => a.path.localeCompare(b.path)),
        );
        return area;
      }),
    updateCodeProjectArea: ({ path, body }, ctx) =>
      mock.mutation('updateCodeProjectArea', null, ctx, data.updateCodeProjectArea, () =>
        change(path.projectId, path.areaId, {
          ...(body.status === undefined ? {} : { status: body.status satisfies ProjectAreaStatus }),
          ...(body.name === undefined ? {} : { name: body.name }),
        }),
      ),
    promoteCodeProjectArea: ({ path }, ctx) =>
      mock.mutation('promoteCodeProjectArea', null, ctx, data.promoteCodeProjectArea, () => {
        const result = data.promoteCodeProjectArea.success;
        return { ...result, area: change(path.projectId, path.areaId, { promotedProjectId: result.project.id }) };
      }),
    demoteCodeProjectArea: ({ path }, ctx) =>
      mock.mutation('demoteCodeProjectArea', null, ctx, data.demoteCodeProjectArea, () => ({
        ...data.demoteCodeProjectArea.success,
        area: change(path.projectId, path.areaId, { promotedProjectId: null }),
      })),
    // @gen:handlers
  };
};

export const areasMockFragment: MockFragment<typeof areasApi> = {
  needs: [codeApi],
  data: createAreasMocks,
  handlers: createAreasMock,
};
