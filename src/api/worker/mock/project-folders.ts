/**
 * Project folders' mock fragment: serves the variants in src/mocks/project-folders.mock.ts (it holds no data itself)
 * and keeps each change, so the board reads it back: a moved or deleted stray leaves the list, a grant flips
 * `mayWriteOutside`.
 */
import type { CodeProject, ProjectFolderBoard, projectFoldersApi } from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import {
  createProjectFoldersMocks,
  SCRATCH_ANSWERING_PROJECT,
  SCRATCH_PROJECT,
  UNKNOWN_PERSON,
} from '../../../mocks/project-folders.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createProjectFoldersMock: MockFeature<typeof projectFoldersApi> = (mock) => {
  const data = mock.data.endpoints;
  const boards = new Map<string, ProjectFolderBoard>();
  const scratch = new Map<string, CodeProject>([
    [SCRATCH_PROJECT.id, SCRATCH_PROJECT],
    [SCRATCH_ANSWERING_PROJECT.id, SCRATCH_ANSWERING_PROJECT],
  ]);
  const current = (projectId: string): ProjectFolderBoard => {
    mock.code?.requireProject(projectId);
    return boards.get(projectId) ?? { ...data.getProjectFolderBoard.populated, projectId };
  };
  const withoutStray = (projectId: string, strayId: string): ProjectFolderBoard => {
    const board = current(projectId);
    if (!board.strays.some((stray) => stray.id === strayId)) {
      throw new ApiFailure(data.moveProjectFolderStray.error.error);
    }
    const next = { ...board, strays: board.strays.filter((stray) => stray.id !== strayId) };
    boards.set(projectId, next);
    return next;
  };
  return {
    getProjectFolderBoard: ({ path }, ctx) =>
      mock.query('getProjectFolderBoard', path.projectId, null, ctx, data.getProjectFolderBoard, (mode) =>
        mode === 'empty' && !boards.has(path.projectId)
          ? { ...data.getProjectFolderBoard.empty, projectId: current(path.projectId).projectId }
          : current(path.projectId),
      ),
    moveProjectFolderStray: ({ path }, ctx) =>
      mock.mutation('moveProjectFolderStray', null, ctx, data.moveProjectFolderStray, () =>
        withoutStray(path.projectId, path.strayId),
      ),
    deleteProjectFolderStray: ({ path }, ctx) =>
      mock.mutation('deleteProjectFolderStray', null, ctx, data.deleteProjectFolderStray, () =>
        withoutStray(path.projectId, path.strayId),
      ),
    setProjectOutsideWriter: ({ path, body }, ctx) =>
      mock.mutation('setProjectOutsideWriter', null, ctx, data.setProjectOutsideWriter, () => {
        const board = current(path.projectId);
        if (path.userId !== board.viewerId) throw new ApiFailure(UNKNOWN_PERSON.error);
        const next = { ...board, mayWriteOutside: body.allowed };
        boards.set(path.projectId, next);
        return next;
      }),
    renameProjectFolder: ({ path, body }, ctx) =>
      mock.mutation('renameProjectFolder', null, ctx, data.renameProjectFolder, () => {
        const board = current(path.projectId);
        // A session of the project is answering: the folder must not move under it (the server answers `conflict`).
        if (path.projectId === SCRATCH_ANSWERING_PROJECT.id) throw new ApiFailure(data.renameProjectFolder.error.error);
        const next = { ...board, folder: body.name };
        boards.set(path.projectId, next);
        return next;
      }),
    startScratchCodeSession: (_request, ctx) =>
      mock.mutation('startScratchCodeSession', null, ctx, data.startScratchCodeSession, () => {
        const made = data.startScratchCodeSession.success;
        scratch.set(made.project.id, made.project);
        return made;
      }),
    listScratchProjects: (_request, ctx) =>
      mock.query('listScratchProjects', undefined, null, ctx, data.listScratchProjects, (mode) =>
        mode === 'empty' ? data.listScratchProjects.empty : { projects: [...scratch.values()] },
      ),
    promoteScratchProject: ({ path, body }, ctx) =>
      mock.mutation('promoteScratchProject', null, ctx, data.promoteScratchProject, () => {
        const project = scratch.get(path.projectId);
        // A session of the project is answering: the folder must not move under it (the server answers `conflict`).
        if (path.projectId === SCRATCH_ANSWERING_PROJECT.id)
          throw new ApiFailure(data.promoteScratchProject.error.error);
        if (project === undefined) throw new ApiFailure(data.promoteScratchProject.error.error);
        scratch.delete(path.projectId);
        return { ...project, name: body.name };
      }),
  };
};

export const projectFoldersMockFragment: MockFragment<typeof projectFoldersApi> = {
  needs: [codeApi],
  data: createProjectFoldersMocks,
  handlers: createProjectFoldersMock,
};
