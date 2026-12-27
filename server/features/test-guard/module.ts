/**
 * Test protection's per-session record (round two, lane TESTS; A5.45; the program's § 2.2;
 * docs/architecture/test-protection.md): the tree each turn started from, and the tests the session created. The rules
 * are packages/agent-runtime/src/guards/test-protect.ts; the record and the turn-end gate are ./service.ts; the world
 * (checkpoints, git) is ./host.ts; the session wiring is server/features/quality/lanes/tests.ts.
 *
 * No routes: the person sees it as the refusals and the "not done" line in the transcript. Removing it: this folder,
 * its line in ../index.ts and the lane's calls. Proof: ./verify-test-guard.test.ts.
 */
import { defineModule } from '../../core/module.ts';

export const testGuardModule = defineModule({
  id: 'test-guard',
  migrations: new URL('./migrations/', import.meta.url),
});
