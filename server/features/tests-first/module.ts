/**
 * Tests-first mode (A5.10; DESIGN.md › Harness ideas › Getting it right 5): the agent writes the failing tests first,
 * the session's person approves them as the specification, and only then does it implement. Both modes (L.7: the
 * table is in the shared subset). The rules: packages/agent-runtime/src/modes/tests-first.ts; the answers: ./access.ts.
 *
 *   getCodeSessionTestsFirst     the session's mode as its card shows it
 *   setCodeSessionTestsFirst     the composer's switch (the session's person only)
 *   answerCodeSessionTestsFirst  approve, ask for changes, or reject (the session's person only)
 *
 * The session wiring: ../sessions/service.ts gates its tool host (./host.ts) and checks the work at a turn's end.
 * Removing it: this folder, its lines in server/features/index.ts and those two calls in ../sessions/service.ts.
 * Proof: ./verify-tests-first.test.ts (the real local app).
 */
import {
  codeTestsFirstAnswerSchema,
  codeTestsFirstSchema,
  setCodeTestsFirstRequestSchema,
} from '../../../src/api/worker/http/tests-first.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { answerTestsFirst, switchTestsFirst, testsFirstView } from './access.ts';

const writeLimit = { bucket: 'code.tests-first.write', limit: 240, windowSeconds: 3600 } as const;
/**
 * `db: 'system'`: the answers open their own short row-level-security transactions (as the sessions routes do), and
 * the switch runs git between them; a request transaction around that would hold SQLite's one connection, which
 * those transactions then wait for forever.
 */
const OWN_TRANSACTIONS = 'system' as const;

export const testsFirstModule = defineModule({
  id: 'tests-first',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, services) {
    routes.add('getCodeSessionTestsFirst', { db: OWN_TRANSACTIONS, response: codeTestsFirstSchema }, ({ path, ctx }) =>
      testsFirstView(services, signedIn(ctx), path.sessionId),
    );
    routes.add(
      'setCodeSessionTestsFirst',
      {
        db: OWN_TRANSACTIONS,
        body: setCodeTestsFirstRequestSchema,
        response: codeTestsFirstSchema,
        rateLimit: writeLimit,
      },
      ({ path, body, ctx }) => switchTestsFirst(services, signedIn(ctx), path.sessionId, body.on),
    );
    routes.add(
      'answerCodeSessionTestsFirst',
      { db: OWN_TRANSACTIONS, body: codeTestsFirstAnswerSchema, response: codeTestsFirstSchema, rateLimit: writeLimit },
      ({ path, body, ctx }) => answerTestsFirst(services, signedIn(ctx), path.sessionId, body),
    );
  },
});
