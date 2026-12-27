/**
 * The coordination room over HTTP (contract: src/api/contract/room.ts): the zod schemas the answers are validated
 * with, and the request schemas the server (server/features/coordination/routes.ts) reads its bodies with.
 */
import * as z from 'zod';
import type { RoomPostKind, RoomResourceKind, roomApi } from '../../contract/index.ts';
import { id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const POST_KINDS = [
  'text',
  'claim',
  'allocation',
  'need',
  'block',
  'handoff',
  'release',
  'notice',
] as const satisfies readonly RoomPostKind[];
const RESOURCE_KINDS = ['machine', 'path', 'resource'] as const satisfies readonly RoomResourceKind[];

export const MAX_ROOM_TEXT = 4000;
export const MAX_ROOM_RESOURCE = 300;
export const MAX_ROOM_MINUTES = 480;

export const roomScopeSchema = z.enum(['project', 'org']);

export const roomResourceSchema = z
  .object({ kind: z.enum(RESOURCE_KINDS), name: z.string().trim().min(1).max(MAX_ROOM_RESOURCE) })
  .readonly();

export const roomPostSchema = z
  .object({
    id,
    scope: roomScopeSchema,
    kind: z.enum(POST_KINDS),
    author: z
      .object({
        kind: z.enum(['person', 'agent', 'system']),
        name: z.string(),
        personId: id.nullable(),
        sessionId: id.nullable(),
      })
      .readonly(),
    text: z.string().max(MAX_ROOM_TEXT),
    resource: roomResourceSchema.nullable(),
    expiresAt: timestamp.nullable(),
    forAgent: z.string().nullable(),
    releases: id.nullable(),
    state: z.enum(['active', 'released', 'expired']).nullable(),
    at: timestamp,
  })
  .readonly();

export const roomViewSchema = z
  .object({
    projectId: id,
    scope: roomScopeSchema,
    posts: z.array(roomPostSchema).readonly(),
    holding: z.array(roomPostSchema).readonly(),
    lead: z.object({ sessionId: id, name: z.string() }).readonly().nullable(),
    agents: z.array(z.object({ sessionId: id, name: z.string(), yours: z.boolean() }).readonly()).readonly(),
    olderCursor: z.string().nullable(),
    canLead: z.boolean(),
    you: id,
  })
  .readonly();

export const roomPostResultSchema = z
  .object({ post: roomPostSchema.nullable(), heldBy: roomPostSchema.nullable() })
  .readonly();

const text = z.string().trim().min(1).max(MAX_ROOM_TEXT);
const note = z.string().trim().max(MAX_ROOM_TEXT);
const minutes = z.number().int().min(1).max(MAX_ROOM_MINUTES);

/**
 * What a person may post. There is no approval, mode or answer kind: the room informs, so an `approve` is refused
 * here as an unknown kind, and the room service refuses it by name for anything that reaches it another way.
 */
export const roomPostRequestSchema = z.discriminatedUnion('kind', [
  z.object({ scope: roomScopeSchema, kind: z.literal('text'), text }).strict(),
  z
    .object({
      scope: roomScopeSchema,
      kind: z.enum(['need', 'block', 'handoff']),
      text,
      resource: roomResourceSchema.exactOptional(),
      forAgent: z.string().trim().min(1).max(100).exactOptional(),
    })
    .strict(),
  z
    .object({
      scope: roomScopeSchema,
      kind: z.literal('claim'),
      resource: roomResourceSchema,
      minutes,
      text: note.exactOptional(),
    })
    .strict(),
  z
    .object({
      scope: roomScopeSchema,
      kind: z.literal('allocation'),
      resource: roomResourceSchema,
      minutes,
      forSessionId: id,
      text: note.exactOptional(),
    })
    .strict(),
]);

export const roomReleaseRequestSchema = z.object({ scope: roomScopeSchema, text: note.exactOptional() }).strict();

export const roomLeadRequestSchema = z.object({ scope: roomScopeSchema, sessionId: id.nullable() }).strict();

export const roomHttp = {
  getCodeRoom: roomViewSchema,
  postToCodeRoom: roomPostResultSchema,
  releaseCodeRoomClaim: roomPostSchema,
  setCodeRoomLead: roomViewSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof roomApi>;
