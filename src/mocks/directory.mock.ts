/**
 * Stub data for the people of this app (src/api/contract/directory.ts): the sample person as the owner, a second
 * admin, a member and a disabled person. Timestamps are fixed so every seed answers the same list. Each says how they
 * sign in, as the engine tells this app's admins (accounts phase 4a): the member was made at the welcome inside
 * AutoHUB (no password, one link), the owner has both; each linked one names that AutoHUB (accounts phase 5c).
 */
import type {
  DirectoryPerson,
  DirectoryPersonList,
  PasswordChangeResult,
  SignInMethods,
} from '../api/contract/index.ts';
import { apiError } from './errors.ts';
import { MOCK_PERSON } from './person.mock.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const OWNER: DirectoryPerson = {
  id: MOCK_PERSON.id,
  displayName: MOCK_PERSON.displayName,
  email: MOCK_PERSON.email,
  admin: true,
  disabled: false,
  owner: true,
  createdAt: '2026-09-01T09:00:00.000Z',
  signIn: { password: true, autohubLinks: 1 },
  hubs: [{ linkId: 'link', hubName: 'Home Lab' }],
};

export const DIRECTORY_PEOPLE: readonly DirectoryPerson[] = [
  OWNER,
  {
    id: 'user-grace',
    displayName: 'Grace Hopper',
    email: 'grace@example.com',
    admin: true,
    disabled: false,
    owner: false,
    createdAt: '2026-10-02T10:30:00.000Z',
    signIn: { password: true, autohubLinks: 0 },
  },
  {
    id: 'user-alan',
    displayName: 'Alan Turing',
    email: 'alan@example.com',
    admin: false,
    disabled: false,
    owner: false,
    createdAt: '2026-10-14T15:00:00.000Z',
    signIn: { password: false, autohubLinks: 1 },
    hubs: [{ linkId: 'link', hubName: 'Home Lab' }],
  },
  {
    id: 'user-ada',
    displayName: 'Ada Lovelace',
    email: 'ada@example.com',
    admin: false,
    disabled: true,
    owner: false,
    createdAt: '2026-11-03T08:15:00.000Z',
    signIn: { password: true, autohubLinks: 0 },
  },
];

export const DIRECTORY_ERRORS = {
  noPerson: apiError('not_found', 'That person does not exist.', 'mock-req-directory-person', false),
  emailTaken: apiError('conflict', 'That email is already taken.', 'mock-req-directory-email', false),
  owner: apiError('conflict', "The install's owner is always an enabled admin.", 'mock-req-directory-owner', false),
};

const DONE: PasswordChangeResult = { done: true };

/** The sample person's ways in (accounts phase 4a): their password, and the one AutoHUB they linked. */
export const MY_SIGN_IN_METHODS: SignInMethods = {
  password: true,
  autohub: [{ linkId: 'link', hubName: 'Home Lab', linkedAt: '2026-12-04T09:00:00.000Z', origin: 'linked' }],
};

export function createDirectoryMocks() {
  return {
    listPeople: {
      populated: { people: DIRECTORY_PEOPLE },
      empty: { people: [OWNER] },
      error: apiError('unavailable', 'The people are temporarily unavailable.', 'mock-req-list-people', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<DirectoryPersonList>,
    createPerson: {
      success: DIRECTORY_PEOPLE[2] ?? OWNER,
      error: apiError('validation', 'The person could not be added.', 'mock-req-create-person', false),
    } satisfies MockMutationVariants<DirectoryPerson>,
    updatePerson: {
      success: DIRECTORY_PEOPLE[2] ?? OWNER,
      error: apiError('validation', 'The person could not be changed.', 'mock-req-update-person', false),
    } satisfies MockMutationVariants<DirectoryPerson>,
    resetPersonPassword: {
      success: DONE,
      error: apiError('validation', 'The password could not be set.', 'mock-req-reset-person-password', false),
    } satisfies MockMutationVariants<PasswordChangeResult>,
    changeOwnPassword: {
      success: DONE,
      error: apiError('forbidden', 'The current password is not right.', 'mock-req-change-own-password', false),
    } satisfies MockMutationVariants<PasswordChangeResult>,
    getMySignInMethods: {
      populated: MY_SIGN_IN_METHODS,
      /** A password, and no AutoHUB linked. */
      empty: { password: true, autohub: [] },
      error: apiError('unavailable', 'Your sign-in methods are temporarily unavailable.', 'mock-req-sign-in', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<SignInMethods>,
    unlinkMyAutohub: {
      success: { password: true, autohub: [] },
      error: apiError('conflict', 'This is your only way in: set a password first.', 'mock-req-unlink-hub', false),
    } satisfies MockMutationVariants<SignInMethods>,
    // @gen:mock-variants
  };
}
