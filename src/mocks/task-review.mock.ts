/**
 * Stub data for a task's branch and review (A2b.10): ALL of its mock data, keyed by endpoint id. The populated task
 * has two commits (one by the agent's session, one by a person) and three changed files (a modification, a new file
 * and a rename). Timestamps are fixed relative to MOCK_EPOCH_MS, so every run is reproducible.
 */
import type { CodeTaskBranchPush, CodeTaskReview } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * 60_000).toISOString();
const sha = (digit: string): string => digit.repeat(40);

export const MOCK_TASK_ID = 'task-parser-fix';

const PATCH = [
  'diff --git a/src/parser.ts b/src/parser.ts',
  '--- a/src/parser.ts',
  '+++ b/src/parser.ts',
  '@@ -10,3 +10,4 @@ export function parse(input: string) {',
  '   const tokens = lex(input);',
  '-  return tokens.map(read);',
  '+  if (tokens.length === 0) return [];',
  '+  return tokens.map(read);',
  ' }',
  '',
].join('\n');

const REVIEW: CodeTaskReview = {
  taskId: MOCK_TASK_ID,
  projectId: 'proj-tiny-math',
  laneId: 'lane-task-parser',
  title: 'Fix the empty-input parser crash',
  branch: `task/${MOCK_TASK_ID}/fix-the-empty-input-parser-crash`,
  base: 'main',
  head: sha('b'),
  mergeBase: sha('a'),
  status: 'active',
  ahead: 2,
  behind: 0,
  testState: 'passed',
  mergeReady: false,
  commits: [
    { sha: sha('b'), subject: 'test(parser): the empty input', author: 'Agent', at: at(4), sessionId: 'sess-1' },
    {
      sha: sha('c'),
      subject: 'fix(parser): an empty input parses to nothing',
      author: 'Ada',
      at: at(9),
      sessionId: null,
    },
  ],
  files: [
    {
      path: 'src/parser.ts',
      previousPath: null,
      status: 'modified',
      additions: 1,
      deletions: 0,
      patch: PATCH,
      truncated: false,
    },
    {
      path: 'src/parser.test.ts',
      previousPath: null,
      status: 'added',
      additions: 6,
      deletions: 0,
      patch: '',
      truncated: false,
    },
    {
      path: 'docs/parsing.md',
      previousPath: 'docs/parser.md',
      status: 'renamed',
      additions: 0,
      deletions: 0,
      patch: '',
      truncated: false,
    },
  ],
};

export function createTaskReviewMocks() {
  return {
    getCodeTaskReview: {
      populated: REVIEW,
      // A task branch opened, nothing committed yet.
      empty: { ...REVIEW, head: sha('a'), ahead: 0, testState: null, commits: [], files: [] },
      error: apiError('not_found', 'That task has no branch yet.', 'mock-req-get-task-review', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CodeTaskReview>,
    openCodeTaskBranch: {
      success: { ...REVIEW, head: sha('a'), ahead: 0, testState: null, commits: [], files: [] },
      error: apiError('validation', 'This project already has 12 open lanes.', 'mock-req-open-task-branch', false),
    } satisfies MockMutationVariants<CodeTaskReview>,
    pushCodeTaskBranch: {
      success: {
        branch: REVIEW.branch,
        remote: 'https://git.example/team/app.git',
        head: sha('b'),
        output: `To https://git.example/team/app.git\n*\t${sha('b')}:refs/heads/${REVIEW.branch}\t[new branch]\nDone`,
      },
      error: apiError(
        'validation',
        'That remote is not one this project may push to; a person adds it first.',
        'mock-req-push-task-branch',
        false,
      ),
    } satisfies MockMutationVariants<CodeTaskBranchPush>,
  };
}
