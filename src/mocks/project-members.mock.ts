/**
 * Stub data for a coding project's members (src/api/contract/project-members.ts). ALL its mock data lives here. The
 * populated sample project has two members added from other organisations; the empty one has none. The address
 * `nobody@example.com` has no account (the add form's refusal). The people a manager may pick (`listShareablePeople`)
 * are the accounts below that are not members yet.
 */
import type {
  AddCodeProjectMemberRequest,
  CodeProjectMember,
  CodeProjectMemberList,
  ShareablePeopleList,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { mockOwnerOf, SAMPLE_PROJECT, SAMPLE_PROJECT_ID } from './code.mock.ts';
import { apiError } from './errors.ts';
import { MOCK_PERSON } from './person.mock.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const days = (n: number) => new Date(MOCK_EPOCH_MS - n * 86_400_000).toISOString();

/** The accounts the mock can add, by address or by id (any other answers `not_found`). */
export const MEMBER_ACCOUNTS: Readonly<Record<string, { readonly userId: string; readonly displayName: string }>> = {
  'grace@example.com': { userId: 'user-grace', displayName: 'Grace Hopper' },
  'alan@example.com': { userId: 'user-alan', displayName: 'Alan Turing' },
  'linus@example.com': { userId: 'user-linus', displayName: 'Linus Ek' },
};

export const SAMPLE_MEMBERS: readonly CodeProjectMember[] = [
  { userId: 'user-grace', displayName: 'Grace Hopper', addedAt: days(12) },
  { userId: 'user-alan', displayName: 'Alan Turing', addedAt: days(3) },
];

const list = (members: readonly CodeProjectMember[]): CodeProjectMemberList => ({
  projectId: SAMPLE_PROJECT_ID,
  owner: mockOwnerOf(SAMPLE_PROJECT),
  members,
  canManage: true,
  acceptsMembers: true,
  viewerId: MOCK_PERSON.id,
});

/** The accounts as people to pick from (`listShareablePeople`), by name. */
export const SHAREABLE_PEOPLE = Object.entries(MEMBER_ACCOUNTS)
  .map(([email, account]) => ({ ...account, email }))
  .sort((a, b) => a.displayName.localeCompare(b.displayName));

/** The account `addCodeProjectMember` names, by address or by id (undefined: none). */
export const memberAccountOf = (body: AddCodeProjectMemberRequest) =>
  'email' in body
    ? MEMBER_ACCOUNTS[body.email.trim().toLowerCase()]
    : SHAREABLE_PEOPLE.find((person) => person.userId === body.userId);

const shareable = (members: readonly CodeProjectMember[]): ShareablePeopleList => ({
  projectId: SAMPLE_PROJECT_ID,
  people: SHAREABLE_PEOPLE.filter((person) => !members.some((member) => member.userId === person.userId)),
});

export const PROJECT_MEMBER_ERRORS = {
  noAccount: apiError('not_found', 'The person does not exist.', 'mock-req-member-person', false),
};

export function createProjectMembersMocks() {
  return {
    listCodeProjectMembers: {
      populated: list(SAMPLE_MEMBERS),
      empty: list([]),
      error: apiError('unavailable', 'The members are temporarily unavailable.', 'mock-req-members', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<CodeProjectMemberList>,
    addCodeProjectMember: {
      success: list(SAMPLE_MEMBERS),
      error: apiError('forbidden', 'You cannot change this project.', 'mock-req-member-add', false),
    } satisfies MockMutationVariants<CodeProjectMemberList>,
    removeCodeProjectMember: {
      success: null,
      error: apiError('forbidden', 'You cannot change this project.', 'mock-req-member-remove', false),
    } satisfies MockMutationVariants<null>,
    listShareablePeople: {
      populated: shareable(SAMPLE_MEMBERS),
      empty: { projectId: SAMPLE_PROJECT_ID, people: [] },
      error: apiError('forbidden', 'You cannot change this project.', 'mock-req-shareable-people', false),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<ShareablePeopleList>,
  };
}
