/**
 * verify-test-matrices (ledger A4.5): a matrix over real browsers with screenshot diffs, each claim with a mutant.
 *
 *   node scripts/verify/test-matrices.ts [--leg hub | all]
 *
 * | Leg | Where the claims live | Needs |
 * | --- | --- | --- |
 * | hub (default) | server/features/test-matrices/verify.ts (the claim table): the server host's browsers, in process | two Playwright browsers here (Chromium and Firefox) |
 *
 *   rq run --class linux --rig <build-host> --hard-pin '<why>' --tier T1 --mem 10 --name <lane> \
 *     -- node scripts/verify/test-matrices.ts --leg all
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from '../lib/paths.ts';

const { values } = parseArgs({ options: { leg: { type: 'string', default: 'hub' } } });
const legs = values.leg === 'all' ? ['hub'] : values.leg.split(',');

let failed = 0;
for (const leg of legs) {
  if (leg === 'hub') {
    // The checks live with the feature (server/features/test-matrices/verify.ts holds the claim table).
    const result = spawnSync(process.execPath, [path.join(REPO_ROOT, 'server/features/test-matrices/verify.ts')], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
    if (result.status !== 0) failed += 1;
  } else throw new Error(`unknown leg ${leg}`);
}
process.stdout.write(
  `\nverify-test-matrices: ${failed === 0 ? 'every leg passed' : `${String(failed)} leg(s) failed`}\n`,
);
process.exitCode = failed === 0 ? 0 : 1;
