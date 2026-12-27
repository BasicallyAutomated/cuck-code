/**
 * Reproduction-first (round two, lane TESTS; A5.45; the program's § 2.3; docs/architecture/quality-program.md): a bug
 * fix starts with a test that reproduces the bug, shown FAILING on the pre-fix tree (the negative control), then the
 * fix, shown with that test and the tests near the change passing. Switch `reproFirst` (tier B, off by default). The
 * rules: packages/agent-runtime/src/modes/repro-first.ts; the world: ./host.ts; the session wiring: ./access.ts
 * through server/features/quality/lanes/tests.ts (the edit seam, the stop gate, the start of each turn) and the tools
 * (`submit_repro`, `could_not_reproduce`, `get_repro`, ../tools/index.ts).
 *
 * No routes: the record is the agent's, and the person reads it in the transcript (the tools' answers, the turn's
 * "not done" line). Removing it: this folder, its line in ../index.ts, the lane's calls and the tool line.
 * Proof: ./verify-repro-first.test.ts.
 */
import { defineModule } from '../../core/module.ts';

export const reproFirstModule = defineModule({
  id: 'repro-first',
  migrations: new URL('./migrations/', import.meta.url),
});
