/**
 * Stub data for a project's areas (src/api/contract/areas.ts). ALL its mock data lives here. The populated sample
 * project is a small monorepo: two confirmed areas (a plugin and an app), one suggestion waiting for a person, and a
 * test fixture detection set aside as ignored. The empty variant has none (a single-package project).
 */
import type {
  CodeProject,
  DemoteProjectAreaResult,
  ProjectArea,
  ProjectAreaList,
  PromoteProjectAreaResult,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_PROJECT, SAMPLE_PROJECT_ID } from './code.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const days = (n: number) => new Date(MOCK_EPOCH_MS - n * 86_400_000).toISOString();

export const SAMPLE_AREAS: readonly ProjectArea[] = [
  {
    id: 'area-server',
    projectId: SAMPLE_PROJECT_ID,
    path: 'apps/server',
    name: '@sample/server',
    kind: 'app',
    status: 'confirmed',
    source: 'workspace',
    promotedProjectId: null,
    createdAt: days(9),
  },
  {
    id: 'area-ui',
    projectId: SAMPLE_PROJECT_ID,
    path: 'packages/ui',
    name: '@sample/ui',
    kind: 'package',
    status: 'suggested',
    source: 'workspace',
    promotedProjectId: null,
    createdAt: days(9),
  },
  {
    id: 'area-fixture',
    projectId: SAMPLE_PROJECT_ID,
    path: 'plugins/fixture-broken',
    name: 'fixture-broken',
    kind: 'plugin',
    status: 'ignored',
    source: 'workspace',
    promotedProjectId: null,
    createdAt: days(9),
  },
  {
    id: 'area-tabletop',
    projectId: SAMPLE_PROJECT_ID,
    path: 'plugins/tabletop',
    name: 'tabletop',
    kind: 'plugin',
    status: 'confirmed',
    source: 'workspace',
    promotedProjectId: null,
    createdAt: days(9),
  },
];

const list = (areas: readonly ProjectArea[]): ProjectAreaList => ({
  projectId: SAMPLE_PROJECT_ID,
  areas,
  canManage: true,
});

const promotedProject: CodeProject = {
  ...SAMPLE_PROJECT,
  id: 'project-tabletop',
  name: 'tabletop',
  description: '',
  createdAt: days(0),
  updatedAt: days(0),
  lastOpenedAt: null,
};

/** A by-hand area's mock id is this prefix plus its folder, slugged. */
export const AREA_ID_PREFIX = 'area-';

export const AREA_ERRORS = {
  notFound: apiError('not_found', 'The area does not exist.', 'mock-req-area', false),
  noFolder: apiError('validation', 'There is no such folder in this project.', 'mock-req-area-folder', false),
};

export function createAreasMocks() {
  const tabletop = SAMPLE_AREAS[3] as ProjectArea;
  return {
    listCodeProjectAreas: {
      populated: list(SAMPLE_AREAS),
      empty: list([]),
      error: apiError('unavailable', 'The areas are temporarily unavailable.', 'mock-req-areas', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<ProjectAreaList>,
    detectCodeProjectAreas: {
      success: list(SAMPLE_AREAS),
      error: apiError('unavailable', 'The project folder could not be read.', 'mock-req-areas-detect', true),
    } satisfies MockMutationVariants<ProjectAreaList>,
    addCodeProjectArea: {
      success: tabletop,
      error: AREA_ERRORS.noFolder,
    } satisfies MockMutationVariants<ProjectArea>,
    updateCodeProjectArea: {
      success: tabletop,
      error: apiError('forbidden', 'You cannot change this project.', 'mock-req-area-update', false),
    } satisfies MockMutationVariants<ProjectArea>,
    promoteCodeProjectArea: {
      success: {
        area: { ...tabletop, promotedProjectId: promotedProject.id },
        project: promotedProject,
        movedMemories: 3,
      },
      error: apiError('conflict', 'This area is already its own project.', 'mock-req-area-promote', false),
    } satisfies MockMutationVariants<PromoteProjectAreaResult>,
    demoteCodeProjectArea: {
      success: { area: tabletop, movedMemories: 3 },
      error: apiError('conflict', 'This area is not promoted.', 'mock-req-area-demote', false),
    } satisfies MockMutationVariants<DemoteProjectAreaResult>,
  };
}
