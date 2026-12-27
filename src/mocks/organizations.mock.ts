/**
 * Stub data for organisations (src/api/contract/organizations.ts): the sample person's personal organisation, one
 * shared organisation they own, with a few members (the people of ./directory.mock.ts), and (accounts phase 5) two
 * businesses of two paired AutoHUBs, as their directories made them.
 */
import type {
  MyOrganization,
  MyOrganizationList,
  OrganizationMember,
  OrganizationMemberList,
} from '../api/contract/index.ts';
import { apiError } from './errors.ts';
import { MOCK_PERSON } from './person.mock.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

/** The sample person's personal organisation (their Personal view: the device acts in it). */
export const PERSONAL_ORGANIZATION: MyOrganization = {
  id: 'org-mock-personal',
  name: MOCK_PERSON.displayName,
  personal: true,
  roleId: 'owner',
  hub: null,
};
export const SHARED_ORGANIZATION: MyOrganization = {
  id: 'org-mock-1',
  name: 'Northwind',
  personal: false,
  roleId: 'owner',
  hub: null,
};
/** The two paired AutoHUBs the businesses below come from (the second is ./app-link.mock.ts › SECOND_APP_LINK). */
export const MOCK_HUBS = {
  first: { linkId: 'link', hubName: 'Home Lab' },
  second: { linkId: '6f1c2a8e-3b4d-4e5f-9a10-b2c3d4e5f601', hubName: 'Harbor Works Hub' },
} as const;

/**
 * Accounts phase 5c: a business of the paired AutoHUB, as its directory made it (the sample person is its admin: the
 * hub marks them `manage`). The account switcher lists it under its hub's heading.
 */
export const BUSINESS_ORGANIZATION: MyOrganization = {
  id: 'org-mock-hub-1',
  name: 'Home Lab Ops',
  personal: false,
  roleId: 'admin',
  hub: MOCK_HUBS.first,
};
/** Accounts phase 5: a business of the second paired AutoHUB, where the sample person is a member. */
export const SECOND_BUSINESS_ORGANIZATION: MyOrganization = {
  id: 'org-mock-hub-2',
  name: 'Harbor Works Yard',
  personal: false,
  roleId: 'member',
  hub: MOCK_HUBS.second,
};

export const MY_ORGANIZATIONS: readonly MyOrganization[] = [
  PERSONAL_ORGANIZATION,
  SHARED_ORGANIZATION,
  BUSINESS_ORGANIZATION,
  SECOND_BUSINESS_ORGANIZATION,
];

/** The shared organisation's members. */
export const ORGANIZATION_MEMBERS: readonly OrganizationMember[] = [
  {
    userId: MOCK_PERSON.id,
    displayName: MOCK_PERSON.displayName,
    email: MOCK_PERSON.email,
    roleId: 'owner',
    disabled: false,
  },
  { userId: 'user-grace', displayName: 'Grace Hopper', email: 'grace@example.com', roleId: 'admin', disabled: false },
  { userId: 'user-alan', displayName: 'Alan Turing', email: 'alan@example.com', roleId: 'member', disabled: false },
];

/**
 * Accounts phase 5: the first business's members: the sample person (its admin: the hub marks them `manage`) and Alan,
 * both given by Home Lab's directory, and Grace, added here by hand.
 */
export const BUSINESS_MEMBERS: readonly OrganizationMember[] = [
  {
    userId: MOCK_PERSON.id,
    displayName: MOCK_PERSON.displayName,
    email: MOCK_PERSON.email,
    roleId: 'admin',
    disabled: false,
    fromHub: true,
  },
  {
    userId: 'user-alan',
    displayName: 'Alan Turing',
    email: 'alan@example.com',
    roleId: 'member',
    disabled: false,
    fromHub: true,
  },
  {
    userId: 'user-grace',
    displayName: 'Grace Hopper',
    email: 'grace@example.com',
    roleId: 'member',
    disabled: false,
    fromHub: false,
  },
];

export const ORGANIZATION_ERRORS = {
  noOrganization: apiError('not_found', 'That organisation does not exist.', 'mock-req-organization', false),
  noMember: apiError('not_found', 'That member does not exist.', 'mock-req-organization-member', false),
  personal: apiError(
    'conflict',
    'A personal organisation has only its owner.',
    'mock-req-organization-personal',
    false,
  ),
  lastOwner: apiError('conflict', 'An organisation keeps at least one owner.', 'mock-req-organization-owner', false),
  member: apiError('conflict', 'That person is already a member.', 'mock-req-organization-already', false),
};

const MEMBERS: OrganizationMemberList = { members: ORGANIZATION_MEMBERS };

export function createOrganizationsMocks() {
  return {
    listMyOrganizations: {
      populated: { organizations: MY_ORGANIZATIONS, currentId: PERSONAL_ORGANIZATION.id },
      empty: { organizations: [PERSONAL_ORGANIZATION], currentId: PERSONAL_ORGANIZATION.id },
      error: apiError(
        'unavailable',
        'Organisations are temporarily unavailable.',
        'mock-req-list-my-organizations',
        true,
      ),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<MyOrganizationList>,
    createOrganization: {
      success: SHARED_ORGANIZATION,
      error: apiError('validation', 'The organisation could not be made.', 'mock-req-create-organization', false),
    } satisfies MockMutationVariants<MyOrganization>,
    listOrganizationMembers: {
      populated: MEMBERS,
      empty: { members: ORGANIZATION_MEMBERS.slice(0, 1) },
      error: apiError(
        'unavailable',
        'The members are temporarily unavailable.',
        'mock-req-list-organization-members',
        true,
      ),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<OrganizationMemberList>,
    addOrganizationMember: {
      success: MEMBERS,
      error: apiError('validation', 'The member could not be added.', 'mock-req-add-organization-member', false),
    } satisfies MockMutationVariants<OrganizationMemberList>,
    updateOrganizationMember: {
      success: MEMBERS,
      error: apiError('validation', 'The role could not be changed.', 'mock-req-update-organization-member', false),
    } satisfies MockMutationVariants<OrganizationMemberList>,
    removeOrganizationMember: {
      success: MEMBERS,
      error: apiError('validation', 'The member could not be removed.', 'mock-req-remove-organization-member', false),
    } satisfies MockMutationVariants<OrganizationMemberList>,
    // @gen:mock-variants
  };
}
