/**
 * The coordination module (A2.41): the coordination room's tables and its endpoints (src/api/contract/room.ts).
 *
 *   GET  /v1/code/projects/:projectId/room                          a room's latest posts, what is held, the lead
 *   POST /v1/code/projects/:projectId/room/posts                    text, a need, a block, a hand-off, a claim, an allocation
 *   POST /v1/code/projects/:projectId/room/claims/:claimId/release  ends a claim
 *   PUT  /v1/code/projects/:projectId/room/lead                     names the room's lead agent
 *
 *   ./room.ts, ./room-store.ts, ./room-repo.ts   the room service and its stores (memory, the old hosted database)
 *   ./room-session.ts                           an agent session's side: its tools and what it is handed at a step boundary
 *   ./service.ts                                A2.23's directory, messages and log (no tables: in memory, per app)
 *
 * The old hosted build only (its policies are the old hosted database's). Removing it: delete ./module.ts, ./routes.ts, ./room-*.ts and
 * ./migrations, its line in server/features/index.ts, and the room's lines in server/features/lanes/session-tools.ts.
 * Docs: docs/architecture/coordination.md.
 */
import { defineModule } from '../../core/module.ts';
import { roomRoutes } from './routes.ts';

export const coordinationModule = defineModule({
  id: 'coordination',
  migrations: new URL('./migrations/', import.meta.url),
  routes: roomRoutes,
});
