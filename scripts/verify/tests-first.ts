/**
 * verify-tests-first (ledger A5.10): tests-first mode, proven as a scripted session plus mutants.
 *
 *   node scripts/verify/tests-first.ts       (through `rq run --class linux --tier T1 --mem 6`)
 *
 * | Claim | Where | Negative control |
 * | --- | --- | --- |
 * | a scripted session writes tests, they fail on the current code, the card appears, a source edit before approval is refused, after approval the implementation makes them pass and the task closes | tests/unit/tests-first/session.test.ts | implementation allowed before approval |
 * | tests that already pass are not a specification; a crash, an empty file and a source change in phase 1 are refused | session.test.ts | tests that pass before implementation accepted as a spec |
 * | an approved test cannot be edited (at the gate, or behind it by a command) without a new approval | session.test.ts | approved tests silently edited |
 * | only the session's person answers; done needs the approved tests to pass | session.test.ts | anyone may answer; done without the tests passing |
 * | the approval card in its four states, at both layout classes | tests/unit/features/code/tests-first-card.test.tsx | |
 *
 * Each mutant is a broken copy of the policy run against the same claims; at least one claim must fail on it.
 */
import { spawnSync } from 'node:child_process';
import { REPO_ROOT } from '../lib/paths.ts';

const result = spawnSync(
  'pnpm',
  [
    'exec',
    'vitest',
    'run',
    '--project',
    'unit',
    'tests/unit/tests-first',
    'tests/unit/features/code/tests-first-card.test.tsx',
    '--maxWorkers',
    '2',
  ],
  { cwd: REPO_ROOT, stdio: 'inherit' },
);
process.stdout.write(`\nverify-tests-first: ${result.status === 0 ? 'green' : 'RED'}\n`);
process.exitCode = result.status === 0 ? 0 : 1;
