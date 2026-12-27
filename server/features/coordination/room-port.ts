/**
 * The hub's side of the room tools (packages/agent-runtime/src/tools/agents/room.ts): an adapter from the room service
 * to the `RoomToolPort` a session's ports get. `run` supplies a service over a store per call (on a server, the
 * session's tenant transaction; in the lanes verify, one memory store); `me` names the session's actor and rooms.
 */
import type {
  ClaimListing,
  RoomPortResult,
  RoomPostListing,
  RoomToolPort,
} from '../../../packages/agent-runtime/src/tools/index.ts';
import { ROOM_RULE, type RoomViewer } from './room-render.ts';
import {
  claimState,
  type RoomActor,
  type RoomLeadRecord,
  type RoomRef,
  type RoomResource,
  type RoomResourceKind,
  RESOURCE_KINDS,
  type RoomService,
  type StoredPost,
} from './room.ts';
import { CoordinationError } from './types.ts';

export interface SessionRooms {
  readonly actor: Extract<RoomActor, { kind: 'agent' }>;
  readonly project: RoomRef;
  /** The organisation's room (none for a session outside an organisation). */
  readonly org: RoomRef | null;
}

export interface RoomPortDeps {
  run<T>(fn: (rooms: RoomService) => Promise<T>): Promise<T>;
  me(sessionId: string): Promise<SessionRooms | null>;
  now(): number;
}

const iso = (ms: number): string => new Date(ms).toISOString();

export function postListing(post: StoredPost, viewer: RoomViewer, now: number): RoomPostListing {
  return {
    id: post.id,
    room: post.scope,
    kind: post.kind,
    from: post.authorName,
    author: post.authorKind,
    trust:
      post.authorKind === 'system'
        ? 'system'
        : post.authorKind === 'person' && post.authorPersonId === viewer.personId
          ? 'your-person'
          : 'untrusted',
    text: post.text,
    resource: post.resource,
    until: post.expiresAt === null ? null : iso(post.expiresAt),
    forAgent: post.forAgent,
    releases: post.releases,
    state: claimState(post, now),
    yours: post.holderSessionId === viewer.sessionId,
    at: iso(post.at),
  };
}

function resourceOf(kind: string | undefined, name: string | undefined): RoomResource | null {
  if (name === undefined || name.trim() === '') return null;
  const chosen = kind ?? 'resource';
  if (!RESOURCE_KINDS.has(chosen))
    throw new CoordinationError('invalid', 'a resource is a machine, a path or a resource');
  return { kind: chosen as RoomResourceKind, name };
}

async function guarded<T>(run: () => Promise<T>): Promise<RoomPortResult<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    if (error instanceof CoordinationError) return { ok: false, reason: error.message };
    throw error;
  }
}

export function roomToolPort(deps: RoomPortDeps): RoomToolPort {
  async function mine(sessionId: string): Promise<SessionRooms> {
    const me = await deps.me(sessionId);
    if (me === null) throw new CoordinationError('not_found', 'this session is in no room');
    return me;
  }
  function pick(me: SessionRooms, room: string): RoomRef {
    if (room === 'org') {
      if (me.org === null) throw new CoordinationError('not_found', 'this project belongs to no organisation room');
      return me.org;
    }
    if (room !== 'project') throw new CoordinationError('invalid', 'a room is `project` or `org`');
    return me.project;
  }
  const viewerOf = (me: SessionRooms): RoomViewer => ({ sessionId: me.actor.sessionId, personId: me.actor.personId });
  const present = (rooms: RoomService, room: RoomRef, name: string): RoomLeadRecord => {
    const found = rooms.present(room.key).filter((entry) => entry.name === name.trim());
    if (found.length !== 1) throw new CoordinationError('not_found', `no agent named ${name} in this room`);
    const entry = found[0] as { readonly sessionId: string; readonly name: string };
    return { sessionId: entry.sessionId, name: entry.name };
  };

  return {
    read(sessionId, input) {
      return guarded(async () => {
        const me = await mine(sessionId);
        const room = pick(me, input.room);
        const reading = await deps.run((rooms) =>
          rooms.read(room, { limit: input.kind === undefined ? input.limit : 200 }),
        );
        const now = deps.now();
        const viewer = viewerOf(me);
        const posts = reading.posts.filter((post) => input.kind === undefined || post.kind === input.kind);
        return {
          room: room.scope,
          posts: posts.slice(-input.limit).map((post) => postListing(post, viewer, now)),
          holding: reading.holding.map((post) => postListing(post, viewer, now)),
          lead: reading.lead?.name ?? null,
          rule: ROOM_RULE,
        };
      });
    },
    post(sessionId, input) {
      return guarded(async () => {
        const me = await mine(sessionId);
        const room = pick(me, input.room);
        const post = await deps.run((rooms) =>
          rooms.post(room, me.actor, {
            kind: input.kind,
            text: input.text,
            resource: resourceOf(input.resourceKind, input.resource),
            forAgent: input.forAgent ?? null,
          }),
        );
        return { postId: post.id };
      });
    },
    claim(sessionId, input) {
      return guarded(async (): Promise<ClaimListing> => {
        const me = await mine(sessionId);
        const room = pick(me, input.room);
        const resource = resourceOf(input.resourceKind, input.resource);
        if (resource === null) throw new CoordinationError('invalid', 'name what you claim');
        const outcome = await deps.run((rooms) =>
          input.forAgent === undefined
            ? rooms.claim(room, me.actor, {
                resource,
                ...(input.minutes === undefined ? {} : { minutes: input.minutes }),
                ...(input.note === undefined ? {} : { text: input.note }),
              })
            : rooms.allocate(room, me.actor, {
                resource,
                forAgent: present(rooms, room, input.forAgent),
                ...(input.minutes === undefined ? {} : { minutes: input.minutes }),
                ...(input.note === undefined ? {} : { text: input.note }),
              }),
        );
        const now = deps.now();
        if (outcome.granted) {
          return {
            granted: true,
            claimId: outcome.post.id,
            until: iso(outcome.post.expiresAt ?? now),
            renewed: outcome.renewed,
          };
        }
        const held = outcome.heldBy;
        return {
          granted: false,
          heldBy: postListing(held, viewerOf(me), now),
          hint: `${held.forAgent ?? held.authorName} holds it until ${iso(held.expiresAt ?? now)}: wait until then (claim again) or use another ${resource.kind}.`,
        };
      });
    },
    release(sessionId, input) {
      return guarded(async () => {
        const me = await mine(sessionId);
        const claim = await deps.run((rooms) => rooms.store.get(input.claimId));
        const room = [me.project, me.org].find((candidate) => candidate !== null && candidate.key === claim?.roomKey);
        if (claim === undefined || room === undefined || room === null) {
          throw new CoordinationError('not_found', 'no such claim in your rooms');
        }
        const released = await deps.run((rooms) => rooms.release(room, me.actor, claim.id, input.note));
        return { releaseId: released.id };
      });
    },
  };
}
