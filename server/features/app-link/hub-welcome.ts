/**
 * The welcome inside AutoHUB (accounts phase 4a, 2026-12-04; src/api/contract/auth.ts › getHubWelcome,
 * completeHubWelcome). From link 2.11 the hub vouches for the person a page is for; one mapped to nobody here yet
 * reaches the engine as a hub VIEWER (./page-door.ts, ./page-identity.ts), whom this answers and nothing else does.
 * They choose, once:
 *  - `create`: a new person of this app, made exactly as an admin's new person is (../directory/service.ts ›
 *    insertPerson: their row, a personal organisation they own; never an admin, whatever they are at the hub) but with
 *    no password: they come in through AutoHUB (they may set one later, `changeOwnPassword`). Refused (409) when the
 *    hub has no email for them, or when the address already belongs to a person here: never an account merged by
 *    email, only linking that one works. Accounts phase 5: when that account has no password (another hub's
 *    directory or welcome made it), the welcome names its hubs (`takenFrom`), where the person sets one first;
 *  - `link`: an account they already have here, proved by its email and password with the LAN page's own check and
 *    lockout (../../core/auth/sign-in.ts; per address, the viewer's page address). It must be enabled and have a
 *    password (as the LAN page's sign-in), and not be linked to another hub person on this link.
 * Either way the row (./hub-people.ts) and the person are made in one transaction, audited (`account.hubCreated`,
 * `account.hubLinked`: no secret), and the answer is the session of the person they now are; their next request
 * through the page door is that person. Accounts phase 5c: the businesses the hub's directory lists them in apply to
 * them in that transaction (./hub-directory.ts › applyHubDirectoryTo).
 *
 * Anonymous in the contract (a hub viewer has no session): this file checks the launch token itself, believes a hub
 * viewer only from this process's page door (`forwardedHubViewerOf`: the mark), and answers anyone else who passes the
 * guard `{ required: false }` (and refuses their `completeHubWelcome`).
 */
import type { FastifyRequest } from 'fastify';
import type { Kysely } from 'kysely';
import type { CompleteHubWelcomeRequest, GetHubWelcomeResult, Session } from '../../../src/api/contract/index.ts';
import { principalFor } from '../../core/auth/person.ts';
import { personAccountSource } from '../../core/auth/person-accounts.ts';
import { LOCAL_ORG_ID } from '../../core/auth/principal.ts';
import { passwordSignsIn, signInLockout, type SignInLockout } from '../../core/auth/sign-in.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { transaction } from '../../core/db/tenancy.ts';
import { conflict, forbidden, HttpError, unauthorized } from '../../core/errors.ts';
import { forwardedHubViewerOf, requestClientKey, type ForwardedHubViewer } from '../../core/http/client-ip.ts';
import type { AppServices } from '../../core/module.ts';
import { localRequestAllowed, localSession } from '../auth/local.ts';
import { emailTaken, insertPerson } from '../directory/service.ts';
import { hubPersonName, hubSignInsOf, linkHubPerson, type HubPersonOrigin } from './hub-people.ts';
import { applyHubDirectoryTo } from './hub-directory.ts';
import { loadLink, type StoredLink } from './repo.ts';

const LOCKOUTS = new WeakMap<AppServices, SignInLockout>();
const lockoutOf = (services: AppServices): SignInLockout => {
  let lockout = LOCKOUTS.get(services);
  if (lockout === undefined) {
    lockout = signInLockout(() => services.now().getTime());
    LOCKOUTS.set(services, lockout);
  }
  return lockout;
};

/** A hub viewer the page door named on the link we have now; null when the request is not one. Throws 401 off-guard. */
async function viewerOf(
  services: AppServices,
  request: FastifyRequest,
): Promise<{ readonly viewer: ForwardedHubViewer; readonly link: StoredLink } | null> {
  if (!localRequestAllowed(request.headers, services.config.LOCAL_TOKEN)) throw unauthorized();
  const viewer = forwardedHubViewerOf(request.headers);
  if (viewer === null) {
    // Anyone else must be a person here (the same guard as every signed-in route).
    if ((await services.hooks.authenticate(request)) === null) throw unauthorized();
    return null;
  }
  // The link the viewer came through (the page door names it); one this app no longer has: nobody.
  const link = await loadLink(services.db, viewer.linkId);
  if (link === undefined) throw unauthorized();
  return { viewer, link };
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type WelcomeTables = { users: { id: string; email_normalized: string; password_hash: string | null } };

/**
 * Accounts phase 5 (its walk): where the account that has `email` is from, when it has no password: the names of the
 * hubs it is linked on (oldest first, ", " between), so the welcome tells a person in two hubs to set a password from
 * there and come back. Null when it has a password (linking with it works now) or is linked on no hub. Never merged.
 */
async function takenFromOf(db: Kysely<CoreTables>, email: string): Promise<string | null> {
  const account = await db
    .$extendTables<WelcomeTables>()
    .selectFrom('users')
    .select(['id', 'password_hash'])
    .where('email_normalized', '=', email.trim().toLowerCase())
    .executeTakeFirst();
  if (account?.password_hash !== null) return null;
  const names = new Set((await hubSignInsOf(db, account.id)).map((link) => link.hubName).filter((name) => name !== ''));
  return names.size === 0 ? null : [...names].join(', ');
}

/** `GET /v1/auth/hub-welcome`: what the welcome shows a hub viewer; `{ required: false }` for anyone else. */
export async function hubWelcome(services: AppServices, request: FastifyRequest): Promise<GetHubWelcomeResult> {
  const asking = await viewerOf(services, request);
  if (asking === null) return { required: false };
  const { viewer, link } = asking;
  const { email } = viewer;
  const addressTaken = email !== null && (await emailTaken(services.db, email));
  return {
    required: true,
    hubName: link.hub_name,
    name: viewer.name,
    email,
    addressTaken,
    // Only with a taken address: where its account is from when it has no password.
    ...(addressTaken ? { takenFrom: await takenFromOf(services.db, email) } : {}),
  };
}

/** `POST /v1/auth/hub-welcome`: the hub viewer's choice (this file's header). */
export async function completeHubWelcome(
  services: AppServices,
  request: FastifyRequest,
  body: CompleteHubWelcomeRequest,
): Promise<Session> {
  const asking = await viewerOf(services, request);
  if (asking === null) throw conflict('You already have an account here: there is nothing to choose.');
  const { viewer, link } = asking;
  const address = requestClientKey(request, services.config.TRUST_PROXY);
  const now = services.now();

  /** The row, and its audit entry, in the caller's transaction. */
  const record = async (trx: Kysely<CoreTables>, userId: string, origin: HubPersonOrigin): Promise<void> => {
    // On THAT link only: the same subject on another hub is another person.
    await linkHubPerson(trx, { linkId: link.id, subject: viewer.subject, userId }, origin, now);
    // Accounts phase 5c: the hub's directory already lists them: their businesses' organisations, at once.
    await applyHubDirectoryTo(trx, services, link, userId);
    const person = await principalFor(trx, userId, now);
    await services.hooks.recordAudit(trx, {
      orgId: LOCAL_ORG_ID,
      action: origin === 'created' ? 'account.hubCreated' : 'account.hubLinked',
      actorId: userId,
      actorName: person?.displayName ?? '',
      targetKind: 'member',
      targetId: userId,
      targetLabel: person?.email ?? '',
      ipAddress: address,
      details: { hub: link.hub_name, subject: viewer.subject },
    });
  };

  let userId: string;
  if (body.mode === 'create') {
    const email = viewer.email;
    if (email === null) throw conflict('AutoHUB has no email for you: link an account you have here instead.');
    // Never merged by address: a taken one is refused before anything is written (insertPerson refuses it again).
    if (await emailTaken(services.db, email)) {
      throw conflict('That email already has an account here: link it with its password instead.');
    }
    userId = await transaction(services.db, async (trx) => {
      const made = await insertPerson(trx, now, {
        email,
        displayName: hubPersonName(viewer.name, email),
        passwordHash: null,
      });
      await record(trx, made, 'created');
      return made;
    });
  } else {
    const lockout = lockoutOf(services);
    if (lockout.lockedOut(address)) {
      throw new HttpError('rate_limited', 'Too many attempts. Wait a minute.', { retryable: true });
    }
    // The LAN page's check: an enabled person with a password, whom the email names (any case, trimmed); a wrong
    // email costs what a wrong password does (a stand-in hash is checked for nobody).
    const signer = await personAccountSource(services.db, { ttlMs: 0 }).byEmail(body.email);
    const signsIn = await passwordSignsIn(signer, body.password);
    if (!signsIn || signer === null) {
      lockout.failed(address);
      throw forbidden('That email or password is not right.');
    }
    lockout.succeeded(address);
    userId = signer.userId;
    await transaction(services.db, (trx) => record(trx, signer.userId, 'linked'));
  }
  const principal = await principalFor(services.db, userId, now);
  if (principal === null) throw unauthorized();
  return localSession(principal, now);
}
