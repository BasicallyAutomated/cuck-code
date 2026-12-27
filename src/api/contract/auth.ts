/**
 * The session: who the app acts as. There is no sign-in (L.11): the engine answers `GET /v1/auth/session` for its
 * one local person (server/features/auth/local.ts › localSession), and that is all of auth that is left.
 *
 * There are no tokens to hand out or refresh either (L.13): a request reaches the engine with the per-launch
 * `LOCAL_TOKEN` as its bearer (loopback: the desktop app, the CLI and the SDK read it from the attach file, L.10), or
 * through the LAN page's gateway, which lets a phone in by its session cookie and adds the token itself (L.17).
 * src/api/worker/http-backend.ts carries it; the token lives as long as its engine.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export interface SessionUser {
  readonly id: Id;
  readonly displayName: string;
  readonly email: string;
  readonly emailVerified: boolean;
  /**
   * One of this app's admins (accounts phase 2f: people, organisations, the machine itself; the first person always
   * is). The app offers Settings › People and "New organization" on it; the engine checks every such request itself.
   * Absent from an engine older than phase 2f: read as not.
   */
  readonly admin?: boolean;
}

/** Who the app acts as. Contains no secret: safe on the main thread. */
export interface Session {
  readonly user: SessionUser;
  /** When the session ends without activity (the local one says "not soon"). */
  readonly expiresAt: IsoTimestamp;
}

/** Why the session changed (pushed as `session.changed`). */
export type SessionChangeReason = 'signed-in' | 'signed-out' | 'expired';

/** Whether this machine still needs its first admin account (`GET /v1/auth/onboarding`). */
export interface GetOnboardingResult {
  readonly required: boolean;
}

/** The first admin's details (`POST /v1/auth/onboarding`). The password is taken once and never returned. */
export interface CompleteOnboardingRequest {
  readonly displayName: string;
  readonly email: string;
  readonly password: string;
}

/** The session the new admin is signed in to, once onboarding is done (`POST /v1/auth/onboarding`). */
export type CompleteOnboardingResult = Session;

/**
 * The welcome inside AutoHUB (accounts phase 4a, 2026-12-04; `GET /v1/auth/hub-welcome`): from link 2.11 the hub
 * vouches for the person it signed in, and the first time an AutoHUB person opens this app there, no person of this
 * app is theirs yet. They choose: a new account here (no password: they come in through AutoHUB, and may set one
 * later), or an account they already have here, proved by its email and password. Never matched by email alone.
 * Anyone else (a person of this app, through any door) is answered `{ required: false }`.
 */
export type GetHubWelcomeResult =
  | { readonly required: false }
  | {
      readonly required: true;
      /** The hub the page is inside (what the link calls it). */
      readonly hubName: string;
      /** Who the hub says they are: their name there (may be ''), their email there (null: it has none). */
      readonly name: string;
      readonly email: string | null;
      /**
       * Their hub email already belongs to a person of this app: a new account is refused, only linking that one
       * (with its password) works. Also refused, with no email.
       */
      readonly addressTaken: boolean;
      /**
       * Accounts phase 5: with `addressTaken`, where that account is from when it has no password: the name(s) of the
       * hub(s) it is linked on (", " between), where the person opens this app and sets a password before linking it
       * here; null when it has a password (linking works now) or no hub. Absent without `addressTaken`, and from an
       * older server.
       */
      readonly takenFrom?: string | null;
    };

/** The choice at the welcome (`POST /v1/auth/hub-welcome`); the password is only compared, never kept or returned. */
export type CompleteHubWelcomeRequest =
  { readonly mode: 'create' } | { readonly mode: 'link'; readonly email: string; readonly password: string };

/**
 * The session of the person the AutoHUB person now is here (the new account, or the linked one). 409 for `create`
 * when the hub has no email for them or the address is taken; 403 for a wrong email or password (five in a minute from
 * one page lock it for a minute: 429); 409 when that account is already linked to another AutoHUB person on this hub.
 */
export type CompleteHubWelcomeResult = Session;

// @gen:types

export const authApi = defineApi({
  endpoints: {
    /** The session: the local person (null when the engine refuses the caller: no launch token, no page cookie). */
    getSession: endpoint.get('/v1/auth/session').returns<Session | null>(),
    getOnboarding: endpoint.get('/v1/auth/onboarding').returns<GetOnboardingResult>(),
    completeOnboarding: endpoint
      .post('/v1/auth/onboarding')
      .body<CompleteOnboardingRequest>()
      .returns<CompleteOnboardingResult>(),
    /**
     * Anonymous in the contract because the AutoHUB person asking has no session here yet: the engine still checks the
     * launch token and who asks itself (server/features/app-link/hub-welcome.ts).
     */
    getHubWelcome: endpoint.get('/v1/auth/hub-welcome').anonymous().returns<GetHubWelcomeResult>(),
    completeHubWelcome: endpoint
      .post('/v1/auth/hub-welcome')
      .body<CompleteHubWelcomeRequest>()
      .anonymous()
      .returns<CompleteHubWelcomeResult>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getSession: (options?: RequestOptions) => request('getSession', {}, options),
    getOnboarding: (options?: RequestOptions) => request('getOnboarding', {}, options),
    completeOnboarding: (body: CompleteOnboardingRequest, options?: RequestOptions) =>
      request('completeOnboarding', { body }, options),
    getHubWelcome: (options?: RequestOptions) => request('getHubWelcome', {}, options),
    completeHubWelcome: (body: CompleteHubWelcomeRequest, options?: RequestOptions) =>
      request('completeHubWelcome', { body }, options),
    // @gen:client
  }),
});
