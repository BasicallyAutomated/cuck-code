/**
 * Stub data for the fleet board's Merge checks panel (ledger A3.31): two merges as `affected --explain` reads them. A
 * one-test fix round runs six checks and names the test; a two-file CLI change runs the server tests it reaches.
 * Timestamps are fixed relative to MOCK_EPOCH_MS.
 */
import type { MergeCheck, MergeCheckRecord, MergeChecksData } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockVariants } from './types.ts';

const MINUTE_MS = 60_000;
const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * MINUTE_MS).toISOString();

const run = (name: string, reasons: readonly string[], scope: string | null = null): MergeCheck => ({
  name,
  selected: true,
  reasons,
  scope,
});
const skip = (name: string, reads: string): MergeCheck => ({
  name,
  selected: false,
  reasons: [`not reached: it reads ${reads}`],
  scope: null,
});

const SKIPPED = [
  skip('server', 'the server tests whose imports reach a change'),
  skip('e2e-chromium-*', 'the specs whose imports or area reach a change, or the boot path and the build'),
  skip('generators-*', 'scripts/gen, the feature list and files holding a @gen anchor'),
  skip('bundles', 'the app build and its size budgets'),
];

export const MERGE_FIX_ROUND: MergeCheckRecord = {
  rev: 'ce51a496',
  base: 'e6fc596d',
  title: 'fix: the extensions test waits for its panel',
  at: at(25),
  changedFiles: 1,
  checks: [
    run('static-fast', ['any change (format:check, brand:check, check:docs and the identifiers read every file)']),
    run('static-types', ['typecheck']),
    run('lint-rest', ['tests/unit/features/code/extensions.test.tsx']),
    run(
      'unit',
      ['vitest node + unit: the tests the change reaches', 'runs tests/unit/features/code/extensions.test.tsx'],
      '1 files',
    ),
    run('capabilities-*', ['group code'], 'code'),
    run('secrets', ['the new commits (gitleaks reads the history)']),
    ...SKIPPED,
  ],
  waveOnly: ['e2e-cross-*', 'e2e-visual', 'browser-cross', 'macos'],
  outsideGate: [],
};

export const MERGE_CLI: MergeCheckRecord = {
  rev: 'c48059d7',
  base: '7a0dc437',
  title: 'merge: the CLI signs in through the browser',
  at: at(140),
  changedFiles: 2,
  checks: [
    run('static-fast', ['any change (format:check, brand:check, check:docs and the identifiers read every file)']),
    run('static-types', ['typecheck']),
    run('lint-packages', ['packages/cli/src/auth.ts', 'packages/cli/test/browser.test.ts']),
    run('unit', ['vitest node + unit: the tests the change reaches'], '10 files'),
    run('server', ['vitest server: the tests the change reaches', 'runs server/features/code/cli.test.ts']),
    run('secrets', ['the new commits (gitleaks reads the history)']),
    skip('e2e-chromium-*', 'the specs whose imports or area reach a change, or the boot path and the build'),
    skip('generators-*', 'scripts/gen, the feature list and files holding a @gen anchor'),
  ],
  waveOnly: ['e2e-cross-*', 'e2e-visual', 'browser-cross', 'macos'],
  outsideGate: ['check:containers'],
};

export function createMergeChecksMocks() {
  return {
    getMergeChecks: {
      populated: { merges: [MERGE_FIX_ROUND, MERGE_CLI] },
      empty: { merges: [] },
      error: apiError('unavailable', 'The merge checks are temporarily unavailable.', 'mock-req-merge-checks', true),
      loading: { delayMs: 1_400 },
    } satisfies MockVariants<MergeChecksData>,
  };
}
