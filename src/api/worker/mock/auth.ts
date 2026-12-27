/**
 * The session's mock fragment: the one person the app acts as (L.11: no sign-in, like the local engine's
 * `localSession`). `?mock=getSession:empty` answers no session, `?mock=getSession:member` the sample member, who is
 * not an admin (accounts phase 5); any other state of it is asked for by name too.
 *
 * Who is asking is the engine's answer to the caller, never a page's state: under a global state (a page's loading,
 * empty or error matrix) the session stays the sample person, answered at once. Accounts phase 3d hangs what a person
 * is offered on it (the Machines tab is this app's admins'), so a page's states never take its own tab away.
 */
import type { GetHubWelcomeResult, Session, authApi } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { HUB_WELCOME_ERRORS, HUB_WELCOMES, linkableAccount, MEMBER_SESSION } from '../../../mocks/auth.mock.ts';
import type { MockFeature } from './context.ts';

/** The engine's lockout of the welcome's link (server/core/auth/sign-in.ts): five refused, then a minute. */
const LINK_TRIES = 5;
const LINK_LOCKOUT_MS = 60_000;

export const createAuthMock: MockFeature<typeof authApi> = (mock) => {
  const variants = mock.data.endpoints;
  const named = mock.scenario.overridden('getSession');
  const session: Session | null =
    named && mock.scenario.seedsEmpty('getSession')
      ? null
      : mock.scenario.names('getSession', 'member')
        ? MEMBER_SESSION
        : variants.getSession.populated;
  /** The welcome inside AutoHUB as the engine keeps it for this one hub person. */
  const welcome = { done: false, addressTaken: false, refused: 0, lockedUntil: 0 };
  return {
    getSession: (_params, ctx) =>
      named
        ? mock.query('getSession', undefined, null, ctx, variants.getSession, (mode) =>
            mode === 'empty' ? variants.getSession.empty : session,
          )
        : mock.run('getSession', null, ctx, () => Promise.resolve(session)),
    getOnboarding: (_params, ctx) => {
      const variants = mock.data.endpoints.getOnboarding;
      // A fresh install only when asked for by name: a page's empty state (the global `empty`) is a set-up machine
      // with nothing in it, never one that stands the onboarding screen in front of every page.
      const fresh = mock.scenario.overridden('getOnboarding');
      return mock.query('getOnboarding', undefined, null, ctx, variants, (mode) =>
        mode === 'empty' && fresh ? variants.empty : variants.populated,
      );
    },
    // The mock keeps no state: every answer is its sample one, so onboarding is always "done" after a success.
    completeOnboarding: (_params, ctx) => {
      const variants = mock.data.endpoints.completeOnboarding;
      return mock.mutation('completeOnboarding', null, ctx, variants, () => variants.success);
    },
    // Accounts phase 4a: nothing to welcome unless asked for by name (`?mock=getHubWelcome:empty`), as onboarding;
    // once a choice succeeded, nothing again. A new account the scenario refuses (`completeHubWelcome:error` or
    // `:errorOnce`) is the engine's 409 for a taken address, so the welcome asked again says the address is taken.
    getHubWelcome: (_params, ctx) => {
      const variants = mock.data.endpoints.getHubWelcome;
      const asked = mock.scenario.overridden('getHubWelcome');
      return mock.query('getHubWelcome', undefined, null, ctx, variants, (mode): GetHubWelcomeResult => {
        if (mode !== 'empty' || !asked || welcome.done) return variants.populated;
        return welcome.addressTaken ? HUB_WELCOMES.addressTaken : variants.empty;
      });
    },
    // The engine's rules: a new account only for a free address; a link names an account by its email (any password:
    // the mock keeps none), and five refused in a row lock linking for a minute (429).
    completeHubWelcome: ({ body }, ctx) => {
      const variants = mock.data.endpoints.completeHubWelcome;
      const takenBefore = welcome.addressTaken;
      // Until it succeeds: a scenario's refusal never reaches the change below.
      if (body.mode === 'create') welcome.addressTaken = true;
      return mock.mutation('completeHubWelcome', null, ctx, variants, () => {
        if (body.mode === 'create') {
          if (takenBefore) throw new ApiFailure(HUB_WELCOME_ERRORS.addressTaken.error);
          welcome.addressTaken = false;
        } else {
          if (mock.now() < welcome.lockedUntil) throw new ApiFailure(HUB_WELCOME_ERRORS.lockedOut.error);
          if (!linkableAccount(body.email)) {
            welcome.refused += 1;
            if (welcome.refused >= LINK_TRIES) {
              welcome.refused = 0;
              welcome.lockedUntil = mock.now() + LINK_LOCKOUT_MS;
            }
            throw new ApiFailure(HUB_WELCOME_ERRORS.wrongPassword.error);
          }
          welcome.refused = 0;
        }
        welcome.done = true;
        return variants.success;
      });
    },
    // @gen:handlers
  };
};
