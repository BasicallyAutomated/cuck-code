/**
 * Stub data for the online repositories panel: ALL of its mock data lives here, keyed by endpoint id. The populated
 * project is a person's own version of an app: the original it was made from has three new commits that merge cleanly,
 * a colleague's branch conflicts with it, and the person's own copy waits for two commits to be pushed.
 */
import type { OnlineRepo, OnlineRepoMergeResult, OnlineRepoRemoved, OnlineReposData } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const HOUR_MS = 3_600_000;
const at = (hoursAgo: number): string => new Date(MOCK_EPOCH_MS - hoursAgo * HOUR_MS).toISOString();

export const ORIGINAL: OnlineRepo = {
  id: 'online-repo-original',
  name: 'The original',
  url: 'https://github.com/example/planner.git',
  branch: 'main',
  credentialSecret: null,
  checkedAt: at(0.2),
  ref: 'refs/remotes/online-original/main',
  incoming: 3,
  outgoing: 2,
  commits: [
    { sha: '9f3c1a7be2d44c0f8a6b5d3e1c2f7a8b9d0e4f61', title: 'Version 2.1', at: at(3) },
    { sha: '41d0e8c39b7a5f6e2d1c0b9a8f7e6d5c4b3a2918', title: 'Reminders can repeat every weekday', at: at(26) },
    { sha: 'c7b2f5a1908e3d4c6b5a79f8e0d1c2b3a4958677', title: 'The week view scrolls to today', at: at(49) },
  ],
  conflicts: [],
  unrelated: false,
};

export const COLLEAGUE: OnlineRepo = {
  id: 'online-repo-colleague',
  name: 'Team themes',
  url: 'https://gitlab.com/example-team/planner-themes.git',
  branch: 'dark-mode',
  credentialSecret: 'TEAM_GIT_TOKEN',
  checkedAt: at(5),
  ref: 'refs/remotes/online-colleague/dark-mode',
  incoming: 1,
  outgoing: 4,
  commits: [{ sha: '2b8e4d6f1a3c5b7d9e0f8a6c4b2d1e3f5a7c9b80', title: 'A softer dark theme', at: at(8) }],
  conflicts: ['src/theme/colors.css', 'src/theme/dark.css'],
  unrelated: false,
};

export const OWN_COPY: OnlineRepo = {
  id: 'online-repo-own',
  name: 'My copy',
  url: 'https://github.com/someone/planner.git',
  branch: 'main',
  credentialSecret: 'MY_GIT_TOKEN',
  checkedAt: at(0.2),
  ref: 'refs/remotes/online-own/main',
  incoming: 0,
  outgoing: 2,
  commits: [],
  conflicts: [],
  unrelated: false,
};

const refused = (code: 'conflict' | 'not_found' | 'validation', message: string, request: string) =>
  apiError(code, message, request, false);

export function createOnlineReposMocks() {
  return {
    listOnlineRepos: {
      populated: { repos: [ORIGINAL, COLLEAGUE, OWN_COPY], branch: 'main' },
      empty: { repos: [], branch: 'main' },
      error: apiError('unavailable', 'Online repositories are temporarily unavailable.', 'mock-req-repos-list', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<OnlineReposData>,
    createOnlineRepo: {
      success: { ...ORIGINAL, checkedAt: null, incoming: null, outgoing: null, commits: [] },
      error: refused('validation', 'That branch of that repository is already here.', 'mock-req-repos-create'),
    } satisfies MockMutationVariants<OnlineRepo>,
    checkOnlineRepo: {
      success: ORIGINAL,
      error: refused('not_found', 'The repository was not found.', 'mock-req-repos-check'),
    } satisfies MockMutationVariants<OnlineRepo>,
    mergeOnlineRepo: {
      success: { outcome: 'merged', files: [], repo: { ...ORIGINAL, incoming: 0, outgoing: 3, commits: [] } },
      error: refused('not_found', 'The repository was not found.', 'mock-req-repos-merge'),
    } satisfies MockMutationVariants<OnlineRepoMergeResult>,
    pushOnlineRepo: {
      success: { ...OWN_COPY, outgoing: 0 },
      error: refused(
        'conflict',
        'My copy has commits this project does not. Merge them first, then push.',
        'mock-req-repos-push',
      ),
    } satisfies MockMutationVariants<OnlineRepo>,
    removeOnlineRepo: {
      success: { removed: true },
      error: refused('not_found', 'The repository was not found.', 'mock-req-repos-remove'),
    } satisfies MockMutationVariants<OnlineRepoRemoved>,
  };
}
