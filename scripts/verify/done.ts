/**
 * verify-done (DESIGN § Verification; ledger A2b.2, A2b.3, A2b.4): the definition of done, its verifier with
 * mutation testing, and the project memory documents.
 *
 *   node scripts/verify/done.ts            (through `heavy --mem 6`; needs git and Node on PATH)
 *   node scripts/verify/done.ts --server   also the server half, on SQLite (it starts a vitest process)
 *
 * In process, against a real git tree, real background test jobs (server/features/test-runs) and real `node --test`:
 *
 * | Check | Claim | Mutant (must make it fail) |
 * | --- | --- | --- |
 * | doneOnlyWhenAllPass | a task is done only when every check passes; a failing one returns it with the report (negative control: a skipped verifier would close it) | the verifier is skipped |
 * | midTaskChange | a definition changed mid-task is the one the next check runs | the definition is read once |
 * | provesNothingBlocks | mutants are planted in the changed code; a new test that passes either way is "proves nothing" and blocks done | mutation never runs; the mutator plants nothing |
 * | plantsNothingIsCaught | a verifier that planted nothing does not pass a task that added tests | nothing planted counts as a pass |
 * | treeRestored | the tree is the task's own after mutation testing | the original is never written back |
 *
 * With `--server` (vitest `server` project): server/features/done-definitions/done-local.test.ts, the definition of
 * done through the real routes on SQLite (L.6). The archived Postgres halves (verify-done, verify-documents) live on
 * `archive/server-mode`.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CHECKS, CheckFailed, type CheckName } from './lib/done-checks.ts';
import { MUTANTS } from './lib/done-mutants.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
let failed = 0;
const line = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

for (const name of Object.keys(CHECKS) as CheckName[]) {
  const started = Date.now();
  try {
    const note = await CHECKS[name]();
    line(`PASS  ${name} (${String(Date.now() - started)} ms)${typeof note === 'string' ? `: ${note}` : ''}`);
  } catch (error) {
    failed += 1;
    line(`FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
    if (!(error instanceof CheckFailed) && error instanceof Error && error.stack) line(error.stack);
  }
}

for (const mutant of MUTANTS) {
  try {
    await CHECKS[mutant.check](mutant.impl);
    failed += 1;
    line(`FAIL  mutant "${mutant.name}" survived ${mutant.check}`);
  } catch (error) {
    if (error instanceof CheckFailed) line(`PASS  mutant "${mutant.name}" caught by ${mutant.check}: ${error.message}`);
    else {
      failed += 1;
      line(
        `FAIL  mutant "${mutant.name}" crashed ${mutant.check}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

const total = Object.keys(CHECKS).length + MUTANTS.length;
line(
  `\nverify-done: ${String(total - failed)}/${String(total)} (${String(Object.keys(CHECKS).length)} checks, ${String(MUTANTS.length)} mutants)`,
);

if (process.argv.includes('--server')) {
  const run = spawnSync(
    'pnpm',
    [
      'exec',
      'vitest',
      'run',
      '--project',
      'server',
      'server/features/done-definitions/done-local.test.ts',
      '--reporter=verbose',
    ],
    { cwd: root, stdio: 'inherit', env: process.env },
  );
  if (run.status !== 0) failed += 1;
}
process.exitCode = failed === 0 ? 0 : 1;
