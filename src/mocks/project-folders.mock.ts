/**
 * Stub data for project folders (GET /v1/code/projects/:projectId/folder and its actions). ALL project-folders mock
 * data lives here. `populated`: a project whose sessions left two files outside (one in the home folder, one in the
 * temp folder) and made one write outside with a reason; `empty`: nothing outside.
 */
import type { CodeProject, ProjectFolderBoard, ScratchCodeSession, ScratchProjectList } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_PROJECT, SAMPLE_PROJECT_ID, SAMPLE_SESSION } from './code.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const minutes = (n: number) => new Date(MOCK_EPOCH_MS - n * 60_000).toISOString();
const SESSION = '7a1d2c3b-0000-4000-8000-00000000a001';
const PERSON = 'user-ada';

const folders: ProjectFolderBoard['folders'] = {
  repository: 'repos',
  plan: '.app/plans',
  note: 'notes',
  artifact: 'artifacts',
  output: 'outputs',
  scratch: '.app/scratch',
};

export const getProjectFolderBoardMock = {
  populated: {
    projectId: SAMPLE_PROJECT_ID,
    folders,
    scratchRetentionDays: 7,
    folder: 'Sample project',
    viewerId: PERSON,
    mayWriteOutside: false,
    canManage: true,
    strays: [
      {
        id: 'stray-1',
        sessionId: SESSION,
        userId: PERSON,
        path: '/home/ada/export.csv',
        via: 'watch',
        reason: null,
        sizeBytes: 2_048,
        seenAt: minutes(12),
        machine: 'hub',
        actionable: true,
        suggestedKind: 'output',
      },
      {
        id: 'stray-2',
        sessionId: SESSION,
        userId: PERSON,
        path: '/tmp/build-notes.md',
        via: 'watch',
        reason: null,
        sizeBytes: 512,
        seenAt: minutes(9),
        machine: 'hub',
        actionable: true,
        suggestedKind: 'note',
      },
    ],
    writes: [
      {
        id: 'write-1',
        sessionId: SESSION,
        userId: PERSON,
        tool: 'fs.write',
        path: '/home/ada/.config/tool/settings.json',
        reason: 'The tool reads its settings only from the home folder.',
        outcome: 'refused_no_permission',
        at: minutes(5),
      },
    ],
  },
  empty: {
    projectId: SAMPLE_PROJECT_ID,
    folders,
    scratchRetentionDays: 7,
    folder: 'Sample project',
    viewerId: PERSON,
    mayWriteOutside: false,
    canManage: true,
    strays: [],
    writes: [],
  },
  error: apiError('not_found', 'The project could not be found.', 'mock-req-project-folder', false),
  loading: { delayMs: 1_400 },
} satisfies MockVariants<ProjectFolderBoard>;

const mutation = (code: 'forbidden' | 'not_found', message: string): MockMutationVariants<ProjectFolderBoard> => ({
  success: getProjectFolderBoardMock.populated,
  error: apiError(code, message, 'mock-req-project-folder-action', false),
});

/** A person the mock does not know (setProjectOutsideWriter names only the reader). */
export const UNKNOWN_PERSON = apiError(
  'not_found',
  'That person could not be found.',
  'mock-req-outside-writer',
  false,
);

/** A Scratch project (P.20): a session started with no project got it. */
export const SCRATCH_PROJECT: CodeProject = {
  ...SAMPLE_PROJECT,
  id: 'proj-scratch-snake',
  name: 'Scratch · snake game',
};

/** A Scratch project whose session is answering now: promoting it is refused (the folder must not move under it). */
export const SCRATCH_ANSWERING_PROJECT: CodeProject = {
  ...SAMPLE_PROJECT,
  id: 'proj-scratch-answering',
  name: 'Scratch · web scraper',
};

const scratchList = {
  populated: { projects: [SCRATCH_PROJECT, SCRATCH_ANSWERING_PROJECT] },
  empty: { projects: [] },
  error: apiError('unavailable', 'The scratch projects could not be listed.', 'mock-req-scratch-list', true),
  loading: { delayMs: 900 },
} satisfies MockVariants<ScratchProjectList>;

export function createProjectFoldersMocks() {
  return {
    getProjectFolderBoard: getProjectFolderBoardMock,
    moveProjectFolderStray: mutation('not_found', 'That file is no longer where the session left it.'),
    deleteProjectFolderStray: mutation('not_found', 'That file is no longer where the session left it.'),
    setProjectOutsideWriter: mutation('forbidden', 'You cannot change who may write outside this project.'),
    startScratchCodeSession: {
      success: { project: SCRATCH_PROJECT, session: { ...SAMPLE_SESSION, projectId: SCRATCH_PROJECT.id } },
      error: apiError('forbidden', 'You cannot start a session here.', 'mock-req-scratch-session', false),
    } satisfies MockMutationVariants<ScratchCodeSession>,
    listScratchProjects: scratchList,
    promoteScratchProject: {
      success: { ...SCRATCH_PROJECT, name: 'Snake game' },
      error: apiError('conflict', 'That project is not a Scratch project.', 'mock-req-scratch-promote', false),
    } satisfies MockMutationVariants<CodeProject>,
    renameProjectFolder: {
      success: { ...getProjectFolderBoardMock.populated, folder: 'Renamed project' },
      error: apiError(
        'conflict',
        'A session of this project is answering: stop it first.',
        'mock-req-rename-folder',
        false,
      ),
    } satisfies MockMutationVariants<ProjectFolderBoard>,
    // @gen:mock-variants
  };
}
