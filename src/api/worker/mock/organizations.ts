/**
 * Organisations' mock fragment (src/api/contract/organizations.ts): serves src/mocks/organizations.mock.ts and keeps
 * each change. It acts as the sample person, an owner of every organisation it lists, and keeps the engine's fixed
 * refusals: a personal organisation takes no members, the last owner stays, a member is added once. The people it adds
 * are the directory's (src/mocks/directory.mock.ts).
 */
import type {
  ApiError,
  MyOrganization,
  OrganizationMember,
  OrganizationMemberList,
  organizationsApi,
} from '../../contract/index.ts';
import { DIRECTORY_PEOPLE } from '../../../mocks/directory.mock.ts';
import {
  BUSINESS_MEMBERS,
  BUSINESS_ORGANIZATION,
  createOrganizationsMocks,
  MY_ORGANIZATIONS,
  ORGANIZATION_ERRORS,
  ORGANIZATION_MEMBERS,
  SHARED_ORGANIZATION,
} from '../../../mocks/organizations.mock.ts';
import { MOCK_PERSON } from '../../../mocks/person.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createOrganizationsMock: MockFeature<typeof organizationsApi> = (mock) => {
  const data = mock.data.endpoints;
  const organizations = new Map<string, MyOrganization>(MY_ORGANIZATIONS.map((org) => [org.id, org]));
  const members = new Map<string, OrganizationMember[]>(
    MY_ORGANIZATIONS.map((org) => [
      org.id,
      org.id === SHARED_ORGANIZATION.id
        ? [...ORGANIZATION_MEMBERS]
        : org.id === BUSINESS_ORGANIZATION.id
          ? [...BUSINESS_MEMBERS]
          : ORGANIZATION_MEMBERS.slice(0, 1),
    ]),
  );
  // The device's choice when the sample person belongs to it (as the engine's principalFor), else their personal one.
  let current: string | null =
    mock.account !== null && organizations.has(mock.account) ? mock.account : (MY_ORGANIZATIONS[0]?.id ?? null);
  const fail = (error: ApiError): never => {
    throw new ApiFailure(error.error);
  };
  const orgOr404 = (orgId: string): MyOrganization =>
    organizations.get(orgId) ?? fail(ORGANIZATION_ERRORS.noOrganization);
  const listOf = (orgId: string): OrganizationMember[] => members.get(orgId) ?? [];
  const answer = (orgId: string): OrganizationMemberList => ({ members: [...listOf(orgId)] });
  const owners = (orgId: string) => listOf(orgId).filter((member) => member.roleId === 'owner').length;
  return {
    listMyOrganizations: (_params, ctx) =>
      mock.query('listMyOrganizations', undefined, null, ctx, data.listMyOrganizations, (mode) =>
        mode === 'empty'
          ? data.listMyOrganizations.empty
          : { organizations: [...organizations.values()], currentId: current },
      ),
    createOrganization: ({ body }, ctx) =>
      mock.mutation('createOrganization', null, ctx, data.createOrganization, () => {
        const org: MyOrganization = {
          id: mock.newId(),
          name: body.name.trim(),
          personal: false,
          roleId: 'owner',
          hub: null,
        };
        organizations.set(org.id, org);
        members.set(org.id, ORGANIZATION_MEMBERS.slice(0, 1));
        current ??= org.id;
        return org;
      }),
    listOrganizationMembers: ({ path }, ctx) =>
      mock.query('listOrganizationMembers', path.accountId, null, ctx, data.listOrganizationMembers, (mode) => {
        orgOr404(path.accountId);
        return mode === 'empty' ? data.listOrganizationMembers.empty : answer(path.accountId);
      }),
    addOrganizationMember: ({ path, body }, ctx) =>
      mock.mutation('addOrganizationMember', null, ctx, data.addOrganizationMember, () => {
        if (orgOr404(path.accountId).personal) fail(ORGANIZATION_ERRORS.personal);
        const person = DIRECTORY_PEOPLE.find((each) => each.id === body.userId) ?? fail(ORGANIZATION_ERRORS.noMember);
        if (listOf(path.accountId).some((member) => member.userId === person.id)) fail(ORGANIZATION_ERRORS.member);
        members.set(path.accountId, [
          ...listOf(path.accountId),
          {
            userId: person.id,
            displayName: person.displayName,
            email: person.email,
            roleId: body.roleId,
            disabled: person.disabled,
          },
        ]);
        return answer(path.accountId);
      }),
    updateOrganizationMember: ({ path, body }, ctx) =>
      mock.mutation('updateOrganizationMember', null, ctx, data.updateOrganizationMember, () => {
        orgOr404(path.accountId);
        const member =
          listOf(path.accountId).find((each) => each.userId === path.userId) ?? fail(ORGANIZATION_ERRORS.noMember);
        if (member.roleId === 'owner' && body.roleId !== 'owner' && owners(path.accountId) === 1) {
          fail(ORGANIZATION_ERRORS.lastOwner);
        }
        members.set(
          path.accountId,
          listOf(path.accountId).map((each) => (each.userId === path.userId ? { ...each, roleId: body.roleId } : each)),
        );
        return answer(path.accountId);
      }),
    removeOrganizationMember: ({ path }, ctx) =>
      mock.mutation('removeOrganizationMember', null, ctx, data.removeOrganizationMember, () => {
        orgOr404(path.accountId);
        const member =
          listOf(path.accountId).find((each) => each.userId === path.userId) ?? fail(ORGANIZATION_ERRORS.noMember);
        if (member.roleId === 'owner' && owners(path.accountId) === 1) fail(ORGANIZATION_ERRORS.lastOwner);
        members.set(
          path.accountId,
          listOf(path.accountId).filter((each) => each.userId !== path.userId),
        );
        if (member.userId === MOCK_PERSON.id) organizations.delete(path.accountId);
        return answer(path.accountId);
      }),
    // @gen:handlers
  };
};

/** Organisations' fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const organizationsMockFragment: MockFragment<typeof organizationsApi> = {
  data: createOrganizationsMocks,
  handlers: createOrganizationsMock,
};
