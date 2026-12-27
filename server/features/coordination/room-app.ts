/**
 * The room on the hub (A2.41): the app's one `RoomState`, a project's two rooms, a person as a room actor, and the
 * `RoomService` over the old hosted database store in a given transaction. ./routes.ts (people) and ./room-session.ts (agents)
 * both build on it, so a person's post and an agent's claim meet in the same rows.
 */
import type { Kysely } from 'kysely';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden, notFound, validation, HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { superviseSessionNow } from '../supervisor/module.ts';
import { pgRoomStore } from './room-repo.ts';
import { orgRoom, projectRoom, RoomService, RoomState, type RoomActor, type RoomRef } from './room.ts';
import { CoordinationError } from './types.ts';

const states = new WeakMap<AppServices, RoomState>();

/** The app's presence, delivery cursors and chatter counts (one per app; rows are shared across servers). */
export function roomStateOf(services: AppServices): RoomState {
  let state = states.get(services);
  if (state === undefined) {
    state = new RoomState({
      now: () => services.now().getTime(),
      onChatter: (event) => {
        services.log.warn({ agent: event.agent, room: event.room, posts: event.posts }, 'room: chatter guard tripped');
        // The supervisor checks the chattering session (not in local mode before L.6 brings it).
        if (event.sessionId !== null && moduleRuns(services, 'supervisor')) {
          superviseSessionNow(services, event.sessionId).catch((error: unknown) => {
            services.log.warn({ err: error }, 'room: the supervisor could not check the session');
          });
        }
      },
    });
    states.set(services, state);
  }
  return state;
}

export function roomServiceOver(services: AppServices, db: Kysely<CoreTables>): RoomService {
  return new RoomService(pgRoomStore(db), roomStateOf(services));
}

export interface ProjectRooms {
  readonly project: RoomRef;
  readonly org: RoomRef | null;
  /** The person may work on the project (name the lead, allocate, release anyone's claim). */
  readonly mayWork: boolean;
}

/** A project's room and its organisation's, for `principal` (404 when they cannot see the project). */
export async function projectRoomsFor(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<ProjectRooms> {
  const project = await openForCode(db, services, principal, projectId, 'read');
  let mayWork = true;
  try {
    await openForCode(db, services, principal, projectId, 'work');
  } catch (error) {
    if (!(error instanceof HttpError) || error.code !== 'forbidden') throw error;
    mayWork = false;
  }
  const orgId = project.place.orgId;
  return {
    project: projectRoom(project.id, orgId),
    org: orgId !== null && principal.org?.id === orgId ? orgRoom(orgId) : null,
    mayWork,
  };
}

export function pickRoom(rooms: ProjectRooms, scope: 'project' | 'org'): RoomRef {
  if (scope === 'project') return rooms.project;
  if (rooms.org === null) throw notFound('The organisation room');
  return rooms.org;
}

export const personActor = (principal: Principal, mayLead: boolean): RoomActor => ({
  kind: 'person',
  personId: principal.userId,
  name: principal.displayName || principal.email,
  mayLead,
});

/** A room refusal as the contract's error envelope. */
export function asHttp(error: unknown): never {
  if (error instanceof CoordinationError) {
    if (error.code === 'not_found') throw notFound('That claim');
    if (error.code === 'forbidden' || error.code === 'peers_inform_only') throw forbidden(error.message);
    throw validation(error.message);
  }
  throw error;
}
