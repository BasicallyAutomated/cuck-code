/**
 * Stub data for the session: the mock acts as one person (L.11: no sign-in, like the local engine), the profile's
 * user of the sample data. `?mock=getSession:empty` answers no session (the engine refused the caller), and
 * `?mock=getSession:member` (accounts phase 5) its member, who is not an admin and has one machine assigned to them
 * (./machines.mock.ts › MACHINE_HOLDERS). There is no token to issue or refresh (L.13).
 */
import type {
  CompleteHubWelcomeResult,
  CompleteOnboardingResult,
  GetHubWelcomeResult,
  GetOnboardingResult,
  Session,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import { MOCK_PERSON } from './person.mock.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const DAY = 24 * 60 * 60_000;

export const MOCK_SESSION: Session = {
  user: {
    id: MOCK_PERSON.id,
    displayName: MOCK_PERSON.displayName,
    email: MOCK_PERSON.email,
    emailVerified: true,
    // The sample person is the install's owner: one of its admins.
    admin: true,
  },
  expiresAt: new Date(MOCK_EPOCH_MS + 30 * DAY).toISOString(),
};

/**
 * Accounts phase 5: the people's member (./directory.mock.ts, made at the welcome inside AutoHUB), signed in and not
 * one of this app's admins; one machine is assigned to them. `?mock=getSession:member` acts as them.
 */
export const MEMBER_SESSION: Session = {
  user: { id: 'user-alan', displayName: 'Alan Turing', email: 'alan@example.com', emailVerified: true, admin: false },
  expiresAt: MOCK_SESSION.expiresAt,
};

/** Who the hub says the page is for, in each case the welcome inside AutoHUB tells apart (accounts phase 4a). */
export const HUB_WELCOMES = {
  /** New here: a new account can be made from their AutoHUB profile (`?mock=getHubWelcome:empty`). */
  newPerson: {
    required: true,
    hubName: 'Home Lab',
    name: 'Jordan Rivera',
    email: 'jordan.rivera@example.com',
    addressTaken: false,
  },
  /** Their AutoHUB address already has an account here (the owner's case): only linking works. */
  addressTaken: {
    required: true,
    hubName: 'Home Lab',
    name: MOCK_PERSON.displayName,
    email: MOCK_PERSON.email,
    addressTaken: true,
    /** That account has a password: linking with it works now. */
    takenFrom: null,
  },
  /**
   * Accounts phase 5: their address's account was made password-less from another AutoHUB (Harbor Works Hub's
   * directory): they set a password from there first, then link it here.
   */
  takenFromHub: {
    required: true,
    hubName: 'Home Lab',
    name: 'Pat Lee',
    email: 'pat.lee@example.com',
    addressTaken: true,
    takenFrom: 'Harbor Works Hub',
  },
  /** AutoHUB has no email for them (nor a name): only linking works. */
  noEmail: { required: true, hubName: 'Home Lab', name: '', email: null, addressTaken: false },
} as const satisfies Readonly<Record<string, GetHubWelcomeResult>>;

/** What the welcome's choices are refused with, as the engine words them (server/features/app-link/hub-welcome.ts). */
export const HUB_WELCOME_ERRORS = {
  addressTaken: apiError(
    'conflict',
    'That email already has an account here: link it with its password instead.',
    'mock-req-hub-welcome-taken',
    false,
  ),
  wrongPassword: apiError('forbidden', 'That email or password is not right.', 'mock-req-hub-welcome-link', false),
  lockedOut: apiError('rate_limited', 'Too many attempts. Wait a minute.', 'mock-req-hub-welcome-locked', true),
};

/**
 * Whether the welcome may link the account with this email (any case): the sample person's, the one account the mock
 * signs in as. The mock keeps no passwords, so any password is right for it, and none for any other email.
 */
export function linkableAccount(email: string): boolean {
  return email.trim().toLowerCase() === MOCK_PERSON.email.toLowerCase();
}

export const getSessionMock = {
  populated: MOCK_SESSION,
  /** Signed out. */
  empty: null,
  error: apiError('unavailable', 'Auth service unavailable.', 'mock-req-get-session', true),
  loading: { delayMs: 1_600 },
} satisfies MockVariants<Session | null>;

export function createAuthMocks() {
  return {
    getSession: getSessionMock,
    getOnboarding: {
      /** The sample machine already has its admin. */
      populated: { required: false },
      /** A fresh install: onboarding is due (only by name, `?mock=getOnboarding:empty`; a global `empty` is set up). */
      empty: { required: true },
      error: apiError(
        'unavailable',
        'Could not check whether this machine is set up yet.',
        'mock-req-get-onboarding',
        true,
      ),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<GetOnboardingResult>,
    completeOnboarding: {
      success: MOCK_SESSION,
      error: apiError('conflict', 'This machine already has an admin account.', 'mock-req-complete-onboarding', false),
    } satisfies MockMutationVariants<CompleteOnboardingResult>,
    getHubWelcome: {
      /** Outside AutoHUB, or a person of this app: nothing to welcome. */
      populated: { required: false },
      /** An AutoHUB person new here (only by name, `?mock=getHubWelcome:empty`, like onboarding's fresh install). */
      empty: HUB_WELCOMES.newPerson,
      error: apiError('unavailable', 'Could not check who you are here.', 'mock-req-get-hub-welcome', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<GetHubWelcomeResult>,
    completeHubWelcome: {
      success: MOCK_SESSION,
      error: apiError('conflict', 'That email is already taken.', 'mock-req-complete-hub-welcome', false),
    } satisfies MockMutationVariants<CompleteHubWelcomeResult>,
    // @gen:mock-variants
  };
}
