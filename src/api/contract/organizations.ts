/**
 * Organisations (accounts phase 2d, 2026-12-02; server/features/organizations). Every person has a personal
 * organisation they own (it never takes other members); this app's admins make shared ones (decided
 * 2026-12-02), and each one's owners and admins add, change and remove its members. Roles are fixed (`owner`, `admin`,
 * `member`, `guest`; their permissions are BUILT_IN_ROLE_PERMISSIONS, never stored). An admin of an organisation may
 * not give or take the owner role (only its owners or this app's admins may), and its last owner stays.
 *
 * Which organisation a request acts in is the device's choice, sent as the `x-cuck-account: <orgId>` header (the realtime
 * socket: `?account=<orgId>` in its URL): honoured only for a member, anyone else's request is in their personal
 * organisation. `listMyOrganizations` answers which one this request resolved to (`currentId`).
 *
 * An organisation's id in a path is `:accountId`: the name the device's choice already has.
 */
import type { Id } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type { BuiltInRoleId } from './permissions.ts';

/**
 * The AutoHUB an organisation comes from (accounts phase 5c): its hub's directory made it for one of that hub's
 * businesses, keeps its name and gives its memberships (admins add people by hand too). `linkId` is the paired hub's
 * link (src/api/contract/app-link.ts); `hubName` what that hub calls itself.
 */
export interface OrganizationHub {
  readonly linkId: string;
  readonly hubName: string;
}

/** An organisation the asking person belongs to. */
export interface MyOrganization {
  readonly id: Id;
  readonly name: string;
  /** Their own personal organisation (one per person; never takes other members). */
  readonly personal: boolean;
  /** Their role in it. */
  readonly roleId: BuiltInRoleId;
  /**
   * Accounts phase 5c: the AutoHUB whose business it is (the switcher's headings); null: one of this app's own.
   * Absent from an older server.
   */
  readonly hub?: OrganizationHub | null;
}

/** The asking person's organisations, in the order they joined, and the one this request acts in. */
export interface MyOrganizationList {
  readonly organizations: readonly MyOrganization[];
  /** The organisation this request resolved to (the device's choice when they are a member, else their personal one). */
  readonly currentId: Id | null;
}

/** A new shared organisation (this app's admins only); its maker is its owner. */
export interface CreateOrganizationRequest {
  readonly name: string;
}

/** A member of an organisation. */
export interface OrganizationMember {
  readonly userId: Id;
  readonly displayName: string;
  readonly email: string;
  readonly roleId: BuiltInRoleId;
  /** The person is disabled in this app (they keep their membership and cannot act). */
  readonly disabled: boolean;
  /**
   * Accounts phase 5: the organisation's AutoHUB gave this membership (its directory keeps it in step: removed here,
   * it comes back with the hub's next directory while the business lists them); false: made here. Absent from an older
   * server.
   */
  readonly fromHub?: boolean;
}

/** An organisation's members, in the order they joined. Every change answers the members it leaves. */
export interface OrganizationMemberList {
  readonly members: readonly OrganizationMember[];
}

/** A person added to an organisation, with their role. */
export interface AddOrganizationMemberRequest {
  readonly userId: Id;
  readonly roleId: BuiltInRoleId;
}

/** A member's new role. */
export interface UpdateOrganizationMemberRequest {
  readonly roleId: BuiltInRoleId;
}

// @gen:types

export const organizationsApi = defineApi({
  endpoints: {
    listMyOrganizations: endpoint.get('/v1/organizations/mine').returns<MyOrganizationList>(),
    createOrganization: endpoint.post('/v1/organizations').body<CreateOrganizationRequest>().returns<MyOrganization>(),
    listOrganizationMembers: endpoint.get('/v1/organizations/:accountId/members').returns<OrganizationMemberList>(),
    addOrganizationMember: endpoint
      .post('/v1/organizations/:accountId/members')
      .body<AddOrganizationMemberRequest>()
      .returns<OrganizationMemberList>(),
    updateOrganizationMember: endpoint
      .patch('/v1/organizations/:accountId/members/:userId')
      .body<UpdateOrganizationMemberRequest>()
      .returns<OrganizationMemberList>(),
    removeOrganizationMember: endpoint
      .delete('/v1/organizations/:accountId/members/:userId')
      .returns<OrganizationMemberList>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** The asking person's organisations and the one this request acts in. */
    listMyOrganizations: (options?: RequestOptions) => request('listMyOrganizations', {}, options),
    createOrganization: (body: CreateOrganizationRequest, options?: RequestOptions) =>
      request('createOrganization', { body }, options),
    listOrganizationMembers: (accountId: Id, options?: RequestOptions) =>
      request('listOrganizationMembers', { path: { accountId } }, options),
    addOrganizationMember: (accountId: Id, body: AddOrganizationMemberRequest, options?: RequestOptions) =>
      request('addOrganizationMember', { path: { accountId }, body }, options),
    updateOrganizationMember: (
      accountId: Id,
      userId: Id,
      body: UpdateOrganizationMemberRequest,
      options?: RequestOptions,
    ) => request('updateOrganizationMember', { path: { accountId, userId }, body }, options),
    removeOrganizationMember: (accountId: Id, userId: Id, options?: RequestOptions) =>
      request('removeOrganizationMember', { path: { accountId, userId } }, options),
    // @gen:client
  }),
});
