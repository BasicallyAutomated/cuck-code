/**
 * verify-co-editing (A4g.9; DESIGN § Worktrees, git and agents working side by side): three scripted agents edit one
 * file through its shared live copy, against real git, the real typecheck and real `node --test` runs, in a temp
 * folder. Every check, then every mutant as the check it must fail (the table is in
 * server/features/co-editing/verify-co-editing.ts).
 *
 *   node scripts/verify/co-editing.ts [check]     (through the memory gate: `heavy --mem 4`; git and Node on PATH)
 */
import { CHECKS, CheckFailed, MUTANTS } from '../../server/features/co-editing/verify-co-editing.ts';

const only = process.argv[2];
let failed = 0;
let ran = 0;
const line = (text: string): void => {
  process.stdout.write(`${text}\n`);
};
const why = (error: unknown): string => (error instanceof Error ? error.message : String(error));

for (const [name, check] of Object.entries(CHECKS)) {
  if (only !== undefined && name !== only) continue;
  ran += 1;
  const started = Date.now();
  try {
    await check({});
    line(`PASS  ${name} (${String(Date.now() - started)} ms)`);
  } catch (error) {
    failed += 1;
    line(`FAIL  ${name}: ${why(error)}`);
    if (!(error instanceof CheckFailed) && error instanceof Error && error.stack) line(error.stack);
  }
}

for (const mutant of MUTANTS) {
  if (only !== undefined && mutant.check !== only) continue;
  ran += 1;
  const check = CHECKS[mutant.check];
  try {
    if (check === undefined) throw new Error(`no check ${mutant.check}`);
    await check(mutant.options);
    failed += 1;
    line(`FAIL  mutant "${mutant.name}" survived ${mutant.check}`);
  } catch (error) {
    if (error instanceof CheckFailed) line(`PASS  mutant "${mutant.name}" caught by ${mutant.check}: ${why(error)}`);
    else {
      failed += 1;
      line(`FAIL  mutant "${mutant.name}" crashed ${mutant.check} instead of failing it: ${why(error)}`);
    }
  }
}

line(`\nverify-co-editing: ${String(ran - failed)}/${String(ran)}`);
process.exitCode = failed === 0 ? 0 : 1;
