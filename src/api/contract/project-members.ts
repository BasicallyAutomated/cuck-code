/**
 * A coding project's members (A1.3; server/features/code/projects-service.ts): the people a project is shared with,
 * from any organisation. Any project may be shared, a personal one too (2026-12-04, accounts phase 3): its
 * members open it and work in it, and never manage it. Who may read the list is who may open the project; a project
 * the caller cannot open is `not_found`, never `forbidden`, as everywhere in the scope rules. Adding and removing
 * someone else needs the right to change the project (`canManage`); anyone may remove themselves (leave).
 *
 * A person is added by their id (picked from `listShareablePeople`) or by the address of their account; an address
 * with no account, an unknown id and a disabled person are `not_found`, the project's own owner is `validation`.
 * Adding someone twice adds them once.
 */
import type { CodeProjectOwner } from './code.ts';
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export interface CodeProjectMember {
  readonly userId: Id;
  readonly displayName: string;
  readonly addedAt: IsoTimestamp;
}

export interface CodeProjectMemberList {
  readonly projectId: Id;
  /**
   * Whose project it is (accounts phase 3c), as the projects list names it: the person of a personal project, the
   * organisation of an organisation's; null for a server-wide one. A member sees it at the top of the panel.
   */
  readonly owner: CodeProjectOwner | null;
  /** Oldest first. */
  readonly members: readonly CodeProjectMember[];
  /** Whether the caller may add and remove members (the project's manage right). */
  readonly canManage: boolean;
  /** Whether the project takes members: every project does since accounts phase 3 (a personal one too). */
  readonly acceptsMembers: boolean;
  /** The caller (who "Leave" removes). */
  readonly viewerId: Id;
}

/** Who to add: a person picked from `listShareablePeople` (their id), or the address of their account. */
export type AddCodeProjectMemberRequest =
  | {
      /** The address of the person's account. */
      readonly email: string;
    }
  | {
      /** The person (`ShareablePerson.userId`). */
      readonly userId: Id;
    };

/** Someone a project can be shared with. */
export interface ShareablePerson {
  readonly userId: Id;
  readonly displayName: string;
  readonly email: string;
}

/**
 * The people the caller may share a project with (its managers only: anyone else is `forbidden`, and a project they
 * cannot open `not_found`): every enabled person of this app but the project's owner and its members, by name. No
 * admin right is needed: it is the project's own picker, not the people directory.
 */
export interface ShareablePeopleList {
  readonly projectId: Id;
  readonly people: readonly ShareablePerson[];
}

// @gen:types

export const projectMembersApi = defineApi({
  endpoints: {
    listCodeProjectMembers: endpoint.get('/v1/code/projects/:projectId/members').returns<CodeProjectMemberList>(),
    addCodeProjectMember: endpoint
      .post('/v1/code/projects/:projectId/members')
      .body<AddCodeProjectMemberRequest>()
      .returns<CodeProjectMemberList>(),
    /** Answers nothing: someone who left may no longer see the project, so there is no list to answer. */
    removeCodeProjectMember: endpoint.delete('/v1/code/projects/:projectId/members/:userId').returns<null>(),
    listShareablePeople: endpoint.get('/v1/code/projects/:projectId/shareable-people').returns<ShareablePeopleList>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** The project's members, and whether the caller may change them. */
    listCodeProjectMembers: (projectId: Id, options?: RequestOptions) =>
      request('listCodeProjectMembers', { path: { projectId } }, options),
    /** Adds a person (picked by id, or by their account's address) to any project. */
    addCodeProjectMember: (projectId: Id, body: AddCodeProjectMemberRequest, options?: RequestOptions) =>
      request('addCodeProjectMember', { path: { projectId }, body }, options),
    /** Removes a member (anyone may remove themselves). */
    removeCodeProjectMember: (projectId: Id, userId: Id, options?: RequestOptions) =>
      request('removeCodeProjectMember', { path: { projectId, userId } }, options),
    /** The people the project's manager may pick to share it with. */
    listShareablePeople: (projectId: Id, options?: RequestOptions) =>
      request('listShareablePeople', { path: { projectId } }, options),
    // @gen:client
  }),
});
