/**
 * Session forks and replays (A5.13; DESIGN.md § Harness ideas 17): fork a code session from any of its steps, replay
 * its recording with another model or prompt (every call answered from the recording, nothing executed), and list
 * what was made from what. The rules: ./fork.ts, ./replay.ts, ./recordings.ts; the routed model: ./replay-
 * model.ts; the answers: ./service.ts. A route file of its own, so the sessions module's files stay untouched.
 *
 *   getCodeSessionLineage   the session's tool steps, its parent and its forks and replays, and the replay models
 *   forkCodeSession         a new session holding the conversation up to a step
 *   replayCodeSession       a new session holding the replay's transcript, and how it went against the recording
 *
 * Proof: ./forks.test.ts (through the HTTP worker), tests/node/work-together/forks.test.ts (the rules).
 */
import {
  codeReplaySchema,
  codeSessionForkSchema,
  codeSessionLineageSchema,
  forkCodeSessionRequestSchema,
  replayRequestSchema,
} from '../../../src/api/worker/http/runs.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { forkVia, lineageView, replayVia } from './service.ts';

const forkLimit = { bucket: 'code.forks.write', limit: 120, windowSeconds: 3600 } as const;
/** A replay calls a model once per step: fewer than forks. */
const replayLimit = { bucket: 'code.replays.write', limit: 30, windowSeconds: 3600 } as const;

export const forksModule = defineModule({
  id: 'forks',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, services) {
    // SQLite has one connection: no request transaction, so a handler's reads on the app's own handle
    // never wait behind it (L.7).
    const local = { db: 'system' } as const;
    routes.add('getCodeSessionLineage', { ...local, response: codeSessionLineageSchema }, ({ path, ctx }) =>
      lineageView(services, signedIn(ctx), path.sessionId),
    );
    routes.add(
      'forkCodeSession',
      { ...local, body: forkCodeSessionRequestSchema, response: codeSessionForkSchema, rateLimit: forkLimit },
      ({ path, body, ctx }) =>
        forkVia(services, signedIn(ctx), path.sessionId, {
          turnId: body.turnId,
          stepIndex: body.stepIndex,
          ...(body.title === undefined ? {} : { title: body.title }),
        }),
    );
    routes.add(
      'replayCodeSession',
      { ...local, body: replayRequestSchema, response: codeReplaySchema, rateLimit: replayLimit },
      ({ body, ctx }) => replayVia(services, signedIn(ctx), body),
    );
  },
});
