/**
 * An agent session's side of the coordination room (A2.41), built for each reply by the lanes' session wiring
 * (server/features/lanes/session-tools.ts):
 *
 *  - the session JOINS its project's room and its organisation's (presence: the room view lists it, the lead picker
 *    and allocations name it);
 *  - its ports get `read_room`, `post_to_room`, `claim` and `release` (ROOM), each call in the person's own
 *    row-level-security transaction;
 *  - `boundary`: what arrived in its rooms since its last step (a person's post, another agent's claim, a release),
 *    rendered for the model (./room-render.ts) and handed over at the next step boundary; a round that did work
 *    resets the room's chatter count.
 *
 * A refusal is answered after its transaction commits, so the chatter guard's notice in the room survives it.
 */
import type { RuntimePorts } from '@cuckcode/agent-runtime/ports';
import { attachHostExtension, ROOM, SWARM, SWARM_TALK } from '@cuckcode/agent-runtime/tools';
import { isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { projectRoomsFor, roomServiceOver } from './room-app.ts';
import { roomToolPort, type SessionRooms } from './room-port.ts';
import { renderDelivery } from './room-render.ts';
import { swarmBoundary, swarmRoomsOf, swarmToolsOf, withSwarmRoom } from './room-swarm.ts';
import type { RoomService } from './room.ts';
import { CoordinationError } from './types.ts';

/** Tools that talk or look, not work: a round of only these is not progress for the chatter guard. */
export const ROOM_TALK: ReadonlySet<string> = new Set(['read_room', 'post_to_room', 'claim', 'release', ...SWARM_TALK]);

export interface RoomSessionWiring {
  attach(ports: RuntimePorts): void;
  /** The room's text for the model at a step boundary (null: nothing new). `after`: the tools the round ran. */
  boundary(after: readonly string[]): Promise<string | null>;
}

export async function roomSessionWiring(
  services: AppServices,
  principal: Principal,
  session: { readonly id: string; readonly projectId: string },
  name: string,
  /** Whether `tool` is talk for the caller's other folders too (list_agents, send_message, list_lanes). */
  isTalk: (tool: string) => boolean = () => false,
): Promise<RoomSessionWiring | null> {
  const tenant = { userId: principal.userId, orgId: principal.org?.id ?? null };
  async function run<T>(fn: (rooms: RoomService) => Promise<T>): Promise<T> {
    const outcome = await withTenant(services.db, tenant, async (db) => {
      try {
        return { ok: true as const, value: await fn(roomServiceOver(services, db)) };
      } catch (error) {
        if (error instanceof CoordinationError) return { ok: false as const, error };
        throw error;
      }
    });
    if (!outcome.ok) throw outcome.error;
    return outcome.value;
  }
  let rooms: SessionRooms;
  try {
    const found = await withTenant(services.db, tenant, (db) =>
      projectRoomsFor(db, services, principal, session.projectId),
    );
    rooms = {
      actor: { kind: 'agent', sessionId: session.id, name, personId: principal.userId },
      project: found.project,
      org: found.org,
    };
  } catch (error) {
    // A project the person can no longer see has no room for them; anything else is a fault, not silence.
    if (!(error instanceof HttpError) || error.code !== 'not_found') throw error;
    services.log.warn({ sessionId: session.id }, 'room: the session joins no room');
    return null;
  }
  const keys = [rooms.project, rooms.org].flatMap((room) => (room === null ? [] : [room.key]));
  const service = roomServiceOver(services, services.db);
  service.join({ sessionId: session.id, name, personId: principal.userId, rooms: keys });
  const list = [rooms.project, ...(rooms.org === null ? [] : [rooms.org])];
  const now = () => services.now().getTime();
  // L.23: the other instances' app rooms, when this app is in a LAN swarm (./room-swarm.ts).
  const swarm = swarmRoomsOf(services);
  return {
    attach(ports) {
      const port = roomToolPort({
        run,
        me: (sessionId) => Promise.resolve(sessionId === session.id ? rooms : null),
        now,
      });
      attachHostExtension(ports, ROOM, swarm === undefined ? port : withSwarmRoom(port, swarm));
      // L.23: the swarm tools (list_swarm, its work, a command on a peer), when this app is in a LAN swarm.
      const swarmTools = swarmToolsOf(services);
      if (swarmTools !== undefined)
        attachHostExtension(
          ports,
          SWARM,
          swarmTools({
            id: session.id,
            name,
            // Its commands on a peer's machine are the session owner's (accounts phase 5), at their level there.
            owner: { userId: principal.userId, serverAdmin: isServerAdmin(principal) },
          }),
        );
    },
    async boundary(after) {
      if (after.some((tool) => !ROOM_TALK.has(tool) && !isTalk(tool))) service.noteProgress(session.id);
      const delivery = await run((room) => room.deliver({ sessionId: session.id, personId: principal.userId }, list));
      const own = renderDelivery(delivery, { sessionId: session.id, personId: principal.userId }, now());
      if (swarm === undefined) return own;
      const remote = swarmBoundary(swarm, session.id);
      return own === null ? remote : remote === null ? own : `${own}\n${remote}`;
    },
  };
}
