/**
 * The person's side of rooms and work across the LAN swarm (L.23 part 1; src/api/contract/swarm.ts):
 *
 *   GET  /v1/swarm/room                    the connected instances' app rooms, read from each now
 *   GET  /v1/swarm/work                    the open work of this app's queue and every connected instance's
 *   POST /v1/swarm/work                    posts work to this app's queue
 *   POST /v1/swarm/work/:itemId/claim      the person takes an item (this app's or a connected instance's)
 *   POST /v1/swarm/work/:itemId/done       … finishes it, saying what was done
 *   POST /v1/swarm/work/:itemId/release    … gives it back to the queue
 *
 * The person's own posts in this app's room go through the room's own routes (server/features/coordination); the
 * swarm relays them. Sessions take work through ./coordination.ts directly.
 */
import type { Principal } from '../../core/auth/principal.ts';
import { HttpError } from '../../core/errors.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';
import {
  completeSwarmWorkRequestSchema,
  postSwarmWorkRequestSchema,
  swarmRoomViewSchema,
  swarmWorkActionRequestSchema,
  swarmWorkItemSchema,
  swarmWorkViewSchema,
} from '../../../src/api/worker/http/swarm.ts';
import type { SwarmCoordination } from './coordination.ts';
import { SwarmCallError } from './coordination-wire.ts';

/** A person holds work as the session `person` of this instance, under their name. */
const asHolder = (principal: Principal) => ({
  sessionId: 'person',
  name: principal.displayName || principal.email || 'you',
});

async function answered<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof SwarmCallError)) throw error;
    if (error.code === 'not_found') throw new HttpError('not_found', error.message);
    if (error.code === 'invalid') throw new HttpError('validation', error.message);
    if (error.code === 'unavailable') throw new HttpError('unavailable', error.message);
    throw new HttpError('conflict', error.message);
  }
}

export function coordinationRoutes(
  routes: Routes,
  coordination: (app: AppServices) => SwarmCoordination,
  app: AppServices,
): void {
  routes.add('getSwarmRoom', { db: 'system', response: swarmRoomViewSchema }, async ({ ctx }) => {
    signedIn(ctx);
    const co = coordination(app);
    return { connected: co.connected(), posts: await co.rooms.read(50) };
  });
  routes.add('listSwarmWork', { db: 'system', response: swarmWorkViewSchema }, async ({ ctx }) => {
    signedIn(ctx);
    const co = coordination(app);
    return { self: co.self, connected: co.connected(), items: await co.listWork({ open: true }) };
  });
  routes.add(
    'postSwarmWork',
    { db: 'system', body: postSwarmWorkRequestSchema, response: swarmWorkItemSchema, idempotent: false },
    async ({ body, ctx }) => {
      const principal = signedIn(ctx);
      return answered(async () => {
        const co = coordination(app);
        return co.postWork({
          title: body.title,
          ...(body.detail === undefined ? {} : { detail: body.detail }),
          postedBy: asHolder(principal).name,
        });
      });
    },
  );
  routes.add(
    'claimSwarmWork',
    { db: 'system', body: swarmWorkActionRequestSchema, response: swarmWorkItemSchema, idempotent: false },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      return answered(() => coordination(app).claimWork(body.instanceId, path.itemId, asHolder(principal)));
    },
  );
  routes.add(
    'completeSwarmWork',
    { db: 'system', body: completeSwarmWorkRequestSchema, response: swarmWorkItemSchema, idempotent: false },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      return answered(() =>
        coordination(app).completeWork(body.instanceId, path.itemId, asHolder(principal), body.result),
      );
    },
  );
  routes.add(
    'releaseSwarmWork',
    { db: 'system', body: swarmWorkActionRequestSchema, response: swarmWorkItemSchema, idempotent: false },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      return answered(() => coordination(app).releaseWork(body.instanceId, path.itemId, asHolder(principal)));
    },
  );
}
