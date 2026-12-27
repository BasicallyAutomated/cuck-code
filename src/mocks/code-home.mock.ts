/**
 * Stub data for the Code tab's home (src/api/contract/code-home.ts): the person's folders of projects, each card's
 * activity and the pins of every kind. ALL its mock data lives here. The populated set has one empty folder
 * ("Experiments"), the sample project's activity (its welcome session, idle) and one pin of each kind; the empty set
 * has none. The live mock (src/api/worker/mock/code-home.ts) starts from the populated folders and keeps each change.
 */
import type {
  CodePin,
  CodePinList,
  CodePinState,
  CodeProjectActivity,
  CodeProjectActivityList,
  CodeProjectGroup,
  CodeProjectGroupList,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_PROJECT, SAMPLE_PROJECT_ID, SAMPLE_SESSION } from './code.mock.ts';
import { SAMPLE_PROJECT_NAME } from './code/sample-project.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const days = (n: number) => new Date(MOCK_EPOCH_MS - n * 86_400_000).toISOString();

/** A mock folder's id is this prefix plus a counter (`group-1`). */
export const GROUP_ID_PREFIX = 'group-';

export const SAMPLE_GROUP: CodeProjectGroup = {
  id: 'group-experiments',
  name: 'Experiments',
  projectIds: [],
  pinnedAt: null,
  createdAt: days(3),
  updatedAt: days(3),
};

const SAMPLE_ACTIVITY: CodeProjectActivity = {
  projectId: SAMPLE_PROJECT_ID,
  lastActivityAt: SAMPLE_SESSION.updatedAt,
  sessions: 1,
  running: 0,
  waiting: 0,
};

const SAMPLE_PINS: readonly CodePin[] = [
  { kind: 'group', pinnedAt: days(1), group: { ...SAMPLE_GROUP, pinnedAt: days(1) } },
  { kind: 'project', pinnedAt: days(2), project: SAMPLE_PROJECT },
  {
    kind: 'session',
    pinnedAt: SAMPLE_SESSION.updatedAt,
    session: { ...SAMPLE_SESSION, pinnedAt: SAMPLE_SESSION.updatedAt },
    projectName: SAMPLE_PROJECT_NAME,
  },
];

export const CODE_HOME_ERRORS = {
  groupNotFound: apiError('not_found', 'The folder does not exist.', 'mock-req-group', false),
  nameTaken: apiError('conflict', 'You already have a folder with that name.', 'mock-req-group-name', false),
  tooMany: apiError('validation', 'You have the most folders you can have.', 'mock-req-group-max', false),
};

const failed = (what: string, requestId: string) => apiError('unavailable', `${what} failed.`, requestId, true);

export function createCodeHomeMocks() {
  const groups: CodeProjectGroupList = { groups: [SAMPLE_GROUP] };
  return {
    listCodeProjectGroups: {
      populated: groups,
      empty: { groups: [] },
      error: apiError('unavailable', 'The folders are temporarily unavailable.', 'mock-req-groups', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<CodeProjectGroupList>,
    createCodeProjectGroup: {
      success: SAMPLE_GROUP,
      error: failed('Creating the folder', 'mock-req-group-create'),
    } satisfies MockMutationVariants<CodeProjectGroup>,
    updateCodeProjectGroup: {
      success: SAMPLE_GROUP,
      error: failed('Renaming the folder', 'mock-req-group-rename'),
    } satisfies MockMutationVariants<CodeProjectGroup>,
    deleteCodeProjectGroup: {
      success: { groups: [] },
      error: failed('Deleting the folder', 'mock-req-group-delete'),
    } satisfies MockMutationVariants<CodeProjectGroupList>,
    placeCodeProject: {
      success: groups,
      error: failed('Moving the project', 'mock-req-group-place'),
    } satisfies MockMutationVariants<CodeProjectGroupList>,
    listCodeProjectActivity: {
      populated: { projects: [SAMPLE_ACTIVITY] },
      empty: { projects: [] },
      error: apiError('unavailable', 'Project activity is temporarily unavailable.', 'mock-req-activity', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<CodeProjectActivityList>,
    listCodePins: {
      populated: { pins: SAMPLE_PINS },
      empty: { pins: [] },
      error: apiError('unavailable', 'Pins are temporarily unavailable.', 'mock-req-pins', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<CodePinList>,
    setCodePin: {
      success: { kind: 'project', targetId: SAMPLE_PROJECT_ID, pinnedAt: days(0) },
      error: failed('Changing the pin', 'mock-req-pin'),
    } satisfies MockMutationVariants<CodePinState>,
  };
}
