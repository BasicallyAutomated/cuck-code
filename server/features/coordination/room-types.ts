/**
 * The coordination room's shapes (A2.41; ./room.ts re-exports them). A room is one channel: an organisation's (`org:<id>`)
 * or a project's (`project:<id>`). Its posts are free text or structured (a claim, an allocation, a need, a block, a
 * hand-off, a release), stored by a `RoomStore` (./room-store.ts in memory, ./room-repo.ts in the old hosted database).
 */

export type RoomScope = 'org' | 'project';

export interface RoomRef {
  /** `org:<orgId>` or `project:<projectId>`. */
  readonly key: string;
  readonly scope: RoomScope;
  /** The organisation it belongs to (a personal or server project's room has none). */
  readonly orgId: string | null;
  readonly projectId: string | null;
}

export const orgRoom = (orgId: string): RoomRef => ({ key: `org:${orgId}`, scope: 'org', orgId, projectId: null });

export const projectRoom = (projectId: string, orgId: string | null): RoomRef => ({
  key: `project:${projectId}`,
  scope: 'project',
  orgId,
  projectId,
});

/** What a post is. `notice` is the system's own (a tripped chatter guard); nobody posts one. */
export type RoomPostKind = 'text' | 'claim' | 'allocation' | 'need' | 'block' | 'handoff' | 'release' | 'notice';

export const POSTABLE_KINDS: ReadonlySet<string> = new Set(['text', 'need', 'block', 'handoff']);

/**
 * Words for acting with someone else's authority. The room informs; it never authorises, so a post of any of these
 * kinds is refused (`peers_inform_only`) whoever sends it: an approval is given in the prompt itself, a mode is raised
 * by the session's person, and nobody answers for a person here.
 */
export const AUTHORITY_KINDS: ReadonlySet<string> = new Set([
  'approve',
  'approval',
  'deny',
  'reject',
  'answer',
  'answer_prompt',
  'raise_mode',
  'mode',
  'set_mode',
  'grant',
  'stop',
  'stop_session',
  'authorize',
  'authorise',
]);

/** What a claim or an allocation holds: a machine (`vega`), a path (`server/features/auth/`) or any named resource. */
export type RoomResourceKind = 'machine' | 'path' | 'resource';

export const RESOURCE_KINDS: ReadonlySet<string> = new Set(['machine', 'path', 'resource']);

export interface RoomResource {
  readonly kind: RoomResourceKind;
  readonly name: string;
}

/** Who acts in a room. `mayLead`: the person may allocate and release anyone's claim (they may work on the project). */
export type RoomActor =
  | { readonly kind: 'person'; readonly personId: string; readonly name: string; readonly mayLead: boolean }
  | { readonly kind: 'agent'; readonly sessionId: string; readonly name: string; readonly personId: string };

/** A post as stored. Times are epoch milliseconds; `seq` orders a store's posts (assigned on insert). */
export interface StoredPost {
  readonly id: string;
  readonly seq: number;
  readonly roomKey: string;
  readonly scope: RoomScope;
  readonly orgId: string | null;
  readonly projectId: string | null;
  readonly kind: RoomPostKind;
  readonly authorKind: 'person' | 'agent' | 'system';
  readonly authorName: string;
  /** The person, or the person the agent works for. */
  readonly authorPersonId: string | null;
  readonly authorSessionId: string | null;
  readonly text: string;
  readonly resource: RoomResource | null;
  readonly expiresAt: number | null;
  /** An allocation's or a hand-off's agent (its name). */
  readonly forAgent: string | null;
  /** Who holds a claim or an allocation: an agent session, or a person (a person's own claim). */
  readonly holderSessionId: string | null;
  readonly holderPersonId: string | null;
  /** A release: the claim it ends. */
  readonly releases: string | null;
  readonly releasedAt: number | null;
  readonly at: number;
}

export type NewPost = Omit<StoredPost, 'seq'>;

export type ClaimState = 'active' | 'released' | 'expired';

export const claimState = (post: StoredPost, now: number): ClaimState | null =>
  post.kind !== 'claim' && post.kind !== 'allocation'
    ? null
    : post.releasedAt !== null
      ? 'released'
      : post.expiresAt !== null && post.expiresAt <= now
        ? 'expired'
        : 'active';

export interface RoomLeadRecord {
  readonly sessionId: string;
  readonly name: string;
}

/** A session present in a room (it joined at its last reply). */
export interface RoomPresence {
  readonly sessionId: string;
  readonly name: string;
  readonly personId: string;
  readonly rooms: readonly string[];
  readonly at: number;
}
