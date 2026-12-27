/**
 * The coordination room (A2.41; server/features/coordination): one channel per organisation and one per project that
 * every agent session and every person who may see it reads and posts to. Posts are free text or structured: a claim
 * of a machine, a path or a resource with an expiry, an allocation, a need, a block, a hand-off, a release. A room
 * informs; it never authorises (no post approves, raises a mode or answers for a person).
 *
 * Both rooms are reached from a project: `scope: 'project'` is its own room, `scope: 'org'` its organisation's (a
 * personal project has none).
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export type RoomScope = 'project' | 'org';
export type RoomPostKind = 'text' | 'claim' | 'allocation' | 'need' | 'block' | 'handoff' | 'release' | 'notice';
export type RoomResourceKind = 'machine' | 'path' | 'resource';
export type RoomClaimState = 'active' | 'released' | 'expired';

export interface RoomResource {
  readonly kind: RoomResourceKind;
  readonly name: string;
}

export interface RoomAuthor {
  readonly kind: 'person' | 'agent' | 'system';
  readonly name: string;
  /** The person, or the person the agent works for. */
  readonly personId: Id | null;
  readonly sessionId: Id | null;
}

export interface RoomPost {
  readonly id: Id;
  readonly scope: RoomScope;
  readonly kind: RoomPostKind;
  readonly author: RoomAuthor;
  readonly text: string;
  readonly resource: RoomResource | null;
  /** A claim's or an allocation's end. */
  readonly expiresAt: IsoTimestamp | null;
  /** An allocation's or a hand-off's agent. */
  readonly forAgent: string | null;
  /** A release: the claim it ended. */
  readonly releases: Id | null;
  /** A claim's or an allocation's state now. */
  readonly state: RoomClaimState | null;
  readonly at: IsoTimestamp;
}

/** An agent session present in the room (it joined at its last reply). */
export interface RoomAgent {
  readonly sessionId: Id;
  readonly name: string;
  readonly yours: boolean;
}

export interface RoomView {
  readonly projectId: Id;
  readonly scope: RoomScope;
  /** The latest posts, oldest first. */
  readonly posts: readonly RoomPost[];
  /** Claims and allocations active now. */
  readonly holding: readonly RoomPost[];
  readonly lead: { readonly sessionId: Id; readonly name: string } | null;
  readonly agents: readonly RoomAgent[];
  /** Older posts: pass as `before`. */
  readonly olderCursor: string | null;
  /** May name the lead, allocate and release anyone's claim (works on the project). */
  readonly canLead: boolean;
  /** The person reading it (their own claims, and their agents', are theirs to release). */
  readonly you: Id;
}

export interface RoomQuery {
  readonly scope?: RoomScope;
  readonly before?: string;
  readonly limit?: number;
}

export type RoomPostRequest =
  | { readonly scope: RoomScope; readonly kind: 'text'; readonly text: string }
  | {
      readonly scope: RoomScope;
      readonly kind: 'need' | 'block' | 'handoff';
      readonly text: string;
      readonly resource?: RoomResource;
      /** A hand-off's agent. */
      readonly forAgent?: string;
    }
  | {
      readonly scope: RoomScope;
      readonly kind: 'claim';
      readonly resource: RoomResource;
      readonly minutes: number;
      readonly text?: string;
    }
  | {
      readonly scope: RoomScope;
      readonly kind: 'allocation';
      readonly resource: RoomResource;
      readonly minutes: number;
      /** The agent (its session) the resource is given to. */
      readonly forSessionId: Id;
      readonly text?: string;
    };

/** A post, or (a claim or an allocation someone else holds) the claim that holds it. */
export interface RoomPostResult {
  readonly post: RoomPost | null;
  readonly heldBy: RoomPost | null;
}

export interface RoomReleaseRequest {
  readonly scope: RoomScope;
  readonly text?: string;
}

export interface RoomLeadRequest {
  readonly scope: RoomScope;
  /** Null clears it. */
  readonly sessionId: Id | null;
}

export const roomApi = defineApi({
  endpoints: {
    getCodeRoom: endpoint.get('/v1/code/projects/:projectId/room').query<RoomQuery>().returns<RoomView>(),
    postToCodeRoom: endpoint
      .post('/v1/code/projects/:projectId/room/posts')
      .body<RoomPostRequest>()
      .returns<RoomPostResult>(),
    releaseCodeRoomClaim: endpoint
      .post('/v1/code/projects/:projectId/room/claims/:claimId/release')
      .body<RoomReleaseRequest>()
      .returns<RoomPost>(),
    setCodeRoomLead: endpoint.put('/v1/code/projects/:projectId/room/lead').body<RoomLeadRequest>().returns<RoomView>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getCodeRoom: (projectId: Id, query: RoomQuery = {}, options?: RequestOptions) =>
      request('getCodeRoom', { path: { projectId }, query }, options),
    postToCodeRoom: (projectId: Id, body: RoomPostRequest, options?: RequestOptions) =>
      request('postToCodeRoom', { path: { projectId }, body }, options),
    releaseCodeRoomClaim: (projectId: Id, claimId: Id, body: RoomReleaseRequest, options?: RequestOptions) =>
      request('releaseCodeRoomClaim', { path: { projectId, claimId }, body }, options),
    setCodeRoomLead: (projectId: Id, body: RoomLeadRequest, options?: RequestOptions) =>
      request('setCodeRoomLead', { path: { projectId }, body }, options),
    // @gen:client
  }),
});
