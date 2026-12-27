/**
 * The people of this app (accounts phase 2c, 2026-12-02; server/features/directory). The first person is the
 * install's owner, made at first-run onboarding: always one of this app's admins, never disabled. The admins add
 * people (each gets a personal organisation they own), disable and enable them, make them admins or not, and set
 * their password; anyone changes their own. A disabled person keeps their rows and can no longer sign in or act: the
 * LAN page ends their sign-ins at once.
 *
 * The list is for the admins and for whoever owns or runs a shared (not personal) organisation: they pick the people
 * to add to it. Passwords are taken (8 to 200 characters, like onboarding's) and never returned.
 *
 * Sign-in methods (accounts phase 4a): a person comes in with their password (the LAN page, the desktop window) and
 * through each AutoHUB they are linked on (the welcome inside AutoHUB, ./auth.ts › completeHubWelcome). An account
 * made at that welcome has no password until its person sets one (`changeOwnPassword` without `current`); a link is
 * removed only while another way in remains.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/** A person of this app. */
export interface DirectoryPerson {
  readonly id: Id;
  readonly displayName: string;
  readonly email: string;
  /** One of this app's admins (people, organisations, the machine itself). */
  readonly admin: boolean;
  /** Can no longer sign in or act; their rows are kept. */
  readonly disabled: boolean;
  /** The install's owner (the first person): always an admin, never disabled. */
  readonly owner: boolean;
  readonly createdAt: IsoTimestamp;
  /** How they sign in (accounts phase 4a): in this app's admins' list only. */
  readonly signIn?: PersonSignIn;
  /**
   * Accounts phase 5c: the AutoHUBs they are synced or linked from (made by a hub's directory, or created or linked at
   * its welcome), oldest first; in this app's admins' list only, and absent for someone with none.
   */
  readonly hubs?: readonly PersonHub[];
}

/** An AutoHUB a person comes from: the paired hub's link and what it calls itself. */
export interface PersonHub {
  readonly linkId: string;
  readonly hubName: string;
}

/** A person's ways in, as their admins see them: a password or not, and on how many AutoHUBs they are linked. */
export interface PersonSignIn {
  readonly password: boolean;
  readonly autohubLinks: number;
}

/** One AutoHUB a person is linked on: they come in through it as their person there. */
export interface AutohubSignIn {
  /** The link (today one, `link`; several AutoHUBs is accounts phase 4b). */
  readonly linkId: string;
  readonly hubName: string;
  readonly linkedAt: IsoTimestamp;
  /**
   * The account was made for them at the welcome, or an existing one they linked with its password, or (accounts phase
   * 5c) made for them by the hub's directory before their first visit (`synced`, no password until they set one).
   */
  readonly origin: 'created' | 'linked' | 'synced';
}

/** How the person asking signs in (`GET /v1/directory/me/sign-in-methods`): their own, never another's. */
export interface SignInMethods {
  readonly password: boolean;
  readonly autohub: readonly AutohubSignIn[];
}

/** Everyone, the owner first, then in the order they were added. */
export interface DirectoryPersonList {
  readonly people: readonly DirectoryPerson[];
}

/** A new person (admins only). Their email is unique, compared in lower case. */
export interface CreatePersonRequest {
  readonly displayName: string;
  readonly email: string;
  readonly password: string;
  /** Also one of this app's admins (default: no). */
  readonly admin?: boolean;
}

/** A change to a person (admins only); each field optional. */
export interface UpdatePersonRequest {
  /** Never for the owner, nor for yourself. */
  readonly disabled?: boolean;
  /** Never false for the owner. */
  readonly admin?: boolean;
  readonly displayName?: string;
}

/** An admin's reset of a person's password: it ends that person's LAN page sign-ins. */
export interface ResetPersonPasswordRequest {
  readonly password: string;
}

/**
 * A person's change of their own password: the current one first. Left out ONLY by a person who has none yet (made at
 * the AutoHUB welcome): it then sets their first one. The engine refuses a missing one when there is a password.
 */
export interface ChangeOwnPasswordRequest {
  readonly current?: string;
  readonly password: string;
}

/** A password was set. */
export interface PasswordChangeResult {
  readonly done: true;
}

// @gen:types

export const directoryApi = defineApi({
  endpoints: {
    listPeople: endpoint.get('/v1/directory/people').returns<DirectoryPersonList>(),
    createPerson: endpoint.post('/v1/directory/people').body<CreatePersonRequest>().returns<DirectoryPerson>(),
    updatePerson: endpoint.patch('/v1/directory/people/:userId').body<UpdatePersonRequest>().returns<DirectoryPerson>(),
    resetPersonPassword: endpoint
      .post('/v1/directory/people/:userId/password')
      .body<ResetPersonPasswordRequest>()
      .returns<PasswordChangeResult>(),
    changeOwnPassword: endpoint
      .post('/v1/directory/me/password')
      .body<ChangeOwnPasswordRequest>()
      .returns<PasswordChangeResult>(),
    getMySignInMethods: endpoint.get('/v1/directory/me/sign-in-methods').returns<SignInMethods>(),
    /** 409 when it is their last way in (no password and no other link); 404 when they are not linked there. */
    unlinkMyAutohub: endpoint.delete('/v1/directory/me/autohub-links/:linkId').returns<SignInMethods>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** The people of this app (admins, and owners or admins of a shared organisation). */
    listPeople: (options?: RequestOptions) => request('listPeople', {}, options),
    createPerson: (body: CreatePersonRequest, options?: RequestOptions) => request('createPerson', { body }, options),
    updatePerson: (userId: Id, body: UpdatePersonRequest, options?: RequestOptions) =>
      request('updatePerson', { path: { userId }, body }, options),
    resetPersonPassword: (userId: Id, body: ResetPersonPasswordRequest, options?: RequestOptions) =>
      request('resetPersonPassword', { path: { userId }, body }, options),
    changeOwnPassword: (body: ChangeOwnPasswordRequest, options?: RequestOptions) =>
      request('changeOwnPassword', { body }, options),
    getMySignInMethods: (options?: RequestOptions) => request('getMySignInMethods', {}, options),
    unlinkMyAutohub: (linkId: string, options?: RequestOptions) =>
      request('unlinkMyAutohub', { path: { linkId } }, options),
    // @gen:client
  }),
});
