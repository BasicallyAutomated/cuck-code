/**
 * The coordination room's endpoints (src/api/contract/room.ts), for people: a project's room or its organisation's,
 * read and posted to through the person's row-level-security transaction. Reading needs only to see the project; a
 * post, a claim and releasing one's own claim too (the room is where people and agents talk); naming the lead,
 * allocating and releasing someone else's claim need to work on the project. A post never approves anything: the
 * request schema has no such kind, and the room service refuses one by name.
 */
import type { RoomPost, RoomView } from '../../../src/api/contract/index.ts';
import {
  roomLeadRequestSchema,
  roomPostRequestSchema,
  roomPostResultSchema,
  roomPostSchema,
  roomReleaseRequestSchema,
  roomViewSchema,
} from '../../../src/api/worker/http/room.ts';
import * as z from 'zod';
import type { Principal } from '../../core/auth/principal.ts';
import { notFound, validation } from '../../core/errors.ts';
import { signedIn, type HandlerContext, type Routes } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';
import { asHttp, personActor, pickRoom, projectRoomsFor, roomServiceOver, type ProjectRooms } from './room-app.ts';
import { claimState, type RoomRef, type RoomService, type StoredPost } from './room.ts';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

const roomQuery = z.object({
  scope: z.enum(['project', 'org']).default('project'),
  before: z
    .string()
    .regex(/^\d{1,18}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
});

export function roomPostView(post: StoredPost, now: number): RoomPost {
  return {
    id: post.id,
    scope: post.scope,
    kind: post.kind,
    author: {
      kind: post.authorKind,
      name: post.authorName,
      personId: post.authorPersonId,
      sessionId: post.authorSessionId,
    },
    text: post.text,
    resource: post.resource,
    expiresAt: post.expiresAt === null ? null : new Date(post.expiresAt).toISOString(),
    forAgent: post.forAgent,
    releases: post.releases,
    state: claimState(post, now),
    at: new Date(post.at).toISOString(),
  };
}

async function viewOf(
  rooms: RoomService,
  projectId: string,
  room: RoomRef,
  principal: Principal,
  mayWork: boolean,
  options: { readonly limit: number; readonly beforeSeq?: number },
  now: number,
): Promise<RoomView> {
  const reading = await rooms.read(room, options);
  const oldest = reading.posts[0];
  return {
    projectId,
    scope: room.scope,
    posts: reading.posts.map((post) => roomPostView(post, now)),
    holding: reading.holding.map((post) => roomPostView(post, now)),
    lead: reading.lead,
    agents: rooms.present(room.key).map((entry) => ({
      sessionId: entry.sessionId,
      name: entry.name,
      yours: entry.personId === principal.userId,
    })),
    olderCursor: oldest !== undefined && reading.posts.length >= options.limit ? String(oldest.seq) : null,
    canLead: mayWork,
    you: principal.userId,
  };
}

/** The agent present in `room` with `sessionId` (an allocation's or the lead's). */
function presentAgent(rooms: RoomService, room: RoomRef, sessionId: string) {
  const found = rooms.present(room.key).find((entry) => entry.sessionId === sessionId);
  if (found === undefined) throw notFound('That agent in this room');
  return { sessionId: found.sessionId, name: found.name };
}

export function roomRoutes(routes: Routes, services: AppServices): void {
  // SQLite has one connection: no request transaction, so a handler's reads on the app's own handle
  // never wait behind it (L.7).
  const local = { db: 'system' } as const;
  const open = async (ctx: HandlerContext, projectId: string) => {
    const principal = signedIn(ctx);
    const rooms: ProjectRooms = await projectRoomsFor(ctx.db, services, principal, projectId);
    return { principal, rooms, service: roomServiceOver(services, ctx.db), now: services.now().getTime() };
  };

  routes.add('getCodeRoom', { ...local, query: roomQuery, response: roomViewSchema }, async ({ path, query, ctx }) => {
    const { principal, rooms, service, now } = await open(ctx, path.projectId);
    const room = pickRoom(rooms, query.scope);
    return viewOf(
      service,
      path.projectId,
      room,
      principal,
      rooms.mayWork,
      { limit: query.limit, ...(query.before === undefined ? {} : { beforeSeq: Number(query.before) }) },
      now,
    );
  });

  routes.add(
    'postToCodeRoom',
    { ...local, body: roomPostRequestSchema, response: roomPostResultSchema },
    async ({ path, body, ctx }) => {
      const { principal, rooms, service, now } = await open(ctx, path.projectId);
      const room = pickRoom(rooms, body.scope);
      const actor = personActor(principal, rooms.mayWork);
      try {
        if (body.kind === 'claim' || body.kind === 'allocation') {
          const outcome =
            body.kind === 'claim'
              ? await service.claim(room, actor, {
                  resource: body.resource,
                  minutes: body.minutes,
                  ...(body.text === undefined ? {} : { text: body.text }),
                })
              : await service.allocate(room, actor, {
                  resource: body.resource,
                  minutes: body.minutes,
                  forAgent: presentAgent(service, room, body.forSessionId),
                  ...(body.text === undefined ? {} : { text: body.text }),
                });
          return outcome.granted
            ? { post: roomPostView(outcome.post, now), heldBy: null }
            : { post: null, heldBy: roomPostView(outcome.heldBy, now) };
        }
        const post = await service.post(room, actor, {
          kind: body.kind,
          text: body.text,
          resource: 'resource' in body ? (body.resource ?? null) : null,
          forAgent: 'forAgent' in body ? (body.forAgent ?? null) : null,
        });
        return { post: roomPostView(post, now), heldBy: null };
      } catch (error) {
        return asHttp(error);
      }
    },
  );

  routes.add(
    'releaseCodeRoomClaim',
    { ...local, body: roomReleaseRequestSchema, response: roomPostSchema },
    async ({ path, body, ctx }) => {
      const { principal, rooms, service, now } = await open(ctx, path.projectId);
      const room = pickRoom(rooms, body.scope);
      try {
        const released = await service.release(room, personActor(principal, rooms.mayWork), path.claimId, body.text);
        return roomPostView(released, now);
      } catch (error) {
        return asHttp(error);
      }
    },
  );

  routes.add(
    'setCodeRoomLead',
    { ...local, body: roomLeadRequestSchema, response: roomViewSchema },
    async ({ path, body, ctx }) => {
      const { principal, rooms, service, now } = await open(ctx, path.projectId);
      const room = pickRoom(rooms, body.scope);
      if (!rooms.mayWork) throw validation('Only a person who works on the project names the room’s lead.');
      try {
        await service.setLead(
          room,
          personActor(principal, rooms.mayWork),
          body.sessionId === null ? null : presentAgent(service, room, body.sessionId),
        );
      } catch (error) {
        asHttp(error);
      }
      return viewOf(service, path.projectId, room, principal, rooms.mayWork, { limit: DEFAULT_LIMIT }, now);
    },
  );
}
