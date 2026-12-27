/**
 * Who is asking (accounts phase 2, 2026-12-02; L.12's before it): a known person
 * of this app, built by ./person.ts › `principalFor` from their row, in the organisation their device chose (their
 * personal one when it chose none, or one they are not a member of). Core (../app.ts) refuses any principal that
 * `principalFor` did not build (`isKnownPerson`), whoever built it. The first person (LOCAL_USER_ID, the admin made
 * at onboarding) and their personal organisation (LOCAL_ORG_ID) keep their fixed ids: every row from before phase 2
 * carries them.
 *
 * What still varies on the one person, by the credential the request came with:
 *  - `sessionId` and `reauthAt`: an MCP connection or a queued run acts with its own id and no recent proof of
 *    identity, so step-up-guarded actions (`requireRecentAuth`) are refused to it;
 *  - `server`: the mode grants. The one person at the machine holds `code.mode.auto` (LOCAL_SERVER_CONTEXT: the app
 *    is theirs, DESIGN § No login); `code.mode.bypass` is held by
 *    nobody by default (DESIGN § Permission modes), so only the hub's calls through the app link carry it
 *    (server/features/app-link/hub-calls.ts);
 *  - `org`: null for work done outside the organisation (a legacy import's pipeline), so it lands in personal scope.
 *
 * Permissions are plain strings (the contract's PERMISSIONS). The one person holds the owner's organisation
 * permissions, so `requirePermission` passes for every one of them; it stays the gate for a principal with no
 * organisation.
 */
import { forbidden, HttpError } from '../errors.ts';
import type { ServerPermission } from './permissions.ts';

/** What the person may do outside the organisation (./permissions.ts): the mode grants the hub's calls carry. */
export interface ServerContext {
  readonly permissions: ReadonlySet<ServerPermission>;
  /** One of this app's admins (`server_admins`): people, organisations, the machine itself. */
  readonly admin?: boolean;
}

export interface OrgContext {
  readonly id: string;
  readonly roleId: string;
  readonly permissions: ReadonlySet<string>;
  /**
   * The person's own personal organisation (`orgs.personal`, and they are its owner): their Personal view
   * (2026-12-04: personal projects show only there). Absent (a principal built by hand): an organisation view.
   */
  readonly personal?: boolean;
}

/**
 * The one person's mode grants at their own machine: Auto (the reviewer decides each action, and the check budget's
 * reviewer checks run). Never Bypass: DESIGN § Permission modes holds it for nobody by default.
 */
export const LOCAL_SERVER_CONTEXT: ServerContext = { permissions: new Set<ServerPermission>(['code.mode.auto']) };

/** The one person of this machine. */
export const LOCAL_USER_ID = '00000000-0000-4000-8000-000000000001';
/** Their hidden organisation: internal, never shown; every `org_id` column carries it. */
export const LOCAL_ORG_ID = '00000000-0000-4000-8000-000000000002';
/** Local mode has no sessions; this id stands for "this machine". */
export const LOCAL_SESSION_ID = '00000000-0000-4000-8000-000000000003';

export interface Principal {
  readonly userId: string;
  readonly sessionId: string;
  readonly email: string;
  readonly displayName: string;
  readonly emailVerified: boolean;
  /** The session's last proof of identity (sign-in or re-authentication): the reauth window's start. */
  readonly reauthAt: Date;
  /** The hidden organisation (LOCAL_ORG_ID); null only for work outside it (a legacy import's pipeline). */
  readonly org: OrgContext | null;
  /** The mode grants; absent = none (the local person: LOCAL_SERVER_CONTEXT; the hub's calls carry their own). */
  readonly server?: ServerContext;
}

/** Whether `principal` holds the person grant `permission` (the modes above `acceptEdits`, ./permissions.ts). */
export function canOnServer(principal: Principal, permission: ServerPermission): boolean {
  return principal.server?.permissions.has(permission) ?? false;
}

/** Whether `principal` may do `permission` in its current organisation. */
export function can(principal: Principal, permission: string): boolean {
  return principal.org?.permissions.has(permission) ?? false;
}

/** Throws `forbidden` unless `principal` may do `permission` in its current organisation. */
export function requirePermission(principal: Principal, permission: string): void {
  if (!can(principal, permission)) throw forbidden(`Missing the '${permission}' permission.`);
}

/**
 * Throws `reauth_required` (403) unless the session proved its identity (signed in, or `POST /v1/auth/reauth`) within
 * the last `windowSeconds` (AUTH_REAUTH_WINDOW). Guards sensitive actions: two-factor set-up and removal, recovery
 * codes, passkeys, password and email changes, account deletion. The client asks again and retries once.
 */
export function requireRecentAuth(principal: Principal, now: Date, windowSeconds: number): void {
  if (now.getTime() - principal.reauthAt.getTime() >= windowSeconds * 1000) {
    throw new HttpError('reauth_required', 'Confirm your identity first.');
  }
}

/**
 * The mark ./person.ts › `principalFor` puts on what it builds. A module-private symbol: no request can carry it, and a
 * module that spreads a principal (`{ ...principal, server }`, the enrichers) keeps it.
 */
const KNOWN = Symbol('a known person (principalFor)');

/** Marks `principal` as built from a person's row (./person.ts only). */
export function knownPerson(principal: Principal): Principal {
  return Object.assign({ ...principal }, { [KNOWN]: true });
}

/** Core's check on every authenticated principal (a proof swaps it for a mutant; production never does). */
export interface PrincipalSeams {
  /** Whether `principal` was built by `principalFor` from a known, enabled person. */
  isKnownPerson(principal: Principal): boolean;
}
const realSeams = (): PrincipalSeams => ({
  isKnownPerson: (principal) => (principal as { [KNOWN]?: true })[KNOWN] === true,
});
export const principalSeams: PrincipalSeams = realSeams();
export function resetPrincipalSeams(): void {
  Object.assign(principalSeams, realSeams());
}

/** Whether `principal` is a known person (core refuses any other: ../app.ts). */
export const isKnownPerson = (principal: Principal): boolean => principalSeams.isKnownPerson(principal);

/**
 * Whether `principal` is one of this app's admins (`server_admins`): people, organisations, the machine itself. The
 * first person (LOCAL_USER_ID, the owner of this install, made at onboarding) always is: their admin rights cannot be
 * taken away, so a principal the server builds for them by hand (a job, an import) keeps them too.
 */
export const isServerAdmin = (principal: Principal): boolean =>
  principal.server?.admin === true || principal.userId === LOCAL_USER_ID;

/**
 * Whether `principal` is in their Personal view (2026-12-04): no current organisation, or their own personal
 * one. Any other organisation is an organisation view, where personal projects never show.
 */
export const inPersonalView = (principal: Principal): boolean =>
  principal.org === null || principal.org.personal === true;

/**
 * Whether `principal` is the install's owner (the first person) in their personal organisation: the one-person check
 * of L.12, unchanged for its callers (the host shell, server projects, the machine's own folders…). Accounts phase 2b
 * moves each caller on purpose: to `isServerAdmin` where any admin may act, or keeps it here where only the owner may.
 */
export const isLocalPerson = (principal: Principal): boolean =>
  principal.userId === LOCAL_USER_ID && (principal.org === null || principal.org.id === LOCAL_ORG_ID);
