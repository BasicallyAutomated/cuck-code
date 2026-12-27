/**
 * The people of this app (accounts phase 2c, 2026-12-02; src/api/contract/directory.ts). Who may do what:
 *  - the list: this app's admins, and anyone who owns or runs a shared (not personal) organisation, since they pick
 *    the people to add to it; everyone has a personal organisation of their own, which never takes members;
 *  - adding a person, changing one, setting their password: admins only. A new person gets a personal organisation
 *    (named after them) that they own, and a `server_admins` row when they are made an admin. People are added once
 *    the install has its owner (first-run onboarding done), so the LAN page's admin account is always the owner's;
 *  - the first person (LOCAL_USER_ID, the install's owner) is always an enabled admin: never disabled, never demoted,
 *    and their password is set by nobody else (another admin resetting it would take their account);
 *  - nobody disables themselves; anyone changes their own password, the current one first (accounts phase 4a: a
 *    person made at the AutoHUB welcome has none, and sets their first one without);
 *  - (accounts phase 4a) a person's sign-in methods are theirs to read and to change: a password or not, and the
 *    AutoHUBs they are linked on (../app-link/hub-people.ts). A link goes only while another way in remains. The
 *    admins' list says how each person signs in (a password or not, how many AutoHUB links) and (accounts phase 5c)
 *    which AutoHUBs they come from (synced by a hub's directory, or created or linked at its welcome), never more.
 * Every change is audited (`person.*`, target `member`, in the owner's organisation's log as onboarding's is). The
 * LAN page's sign-ins are ended by the routes (./module.ts) once the change has committed.
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type {
  AuditAction,
  CreatePersonRequest,
  DirectoryPerson,
  DirectoryPersonList,
  SignInMethods,
  UpdatePersonRequest,
} from '../../../src/api/contract/index.ts';
import { setAdminPassword } from '../../core/auth/admin-account.ts';
import { hashPassword } from '../../core/auth/password.ts';
import { isServerAdmin, LOCAL_ORG_ID, LOCAL_USER_ID, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { isUniqueViolation } from '../../core/db/errors.ts';
import { conflict, forbidden, notFound } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { hubLinksOfPeople, hubSignInsOf, unlinkHubPerson } from '../app-link/hub-people.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type DirectoryTables = {
  users: {
    id: string;
    email: string;
    email_normalized: string;
    display_name: string;
    password_hash: string | null;
    disabled_at: Date | null;
    onboarding_completed_at: Date | null;
    created_at: Date;
    updated_at: Date;
  };
  orgs: { id: string; name: string; personal: boolean; member_count: number; created_at: Date };
  org_members: { org_id: string; user_id: string; role_id: string; created_at: Date };
  server_admins: { user_id: string; granted_by: string | null; created_at: Date };
};

type Db = Kysely<CoreTables>;
const tablesOf = (db: Db) => db.$extendTables<DirectoryTables>();

/** Who asked, from where: what an audit entry records of the request. */
export interface Asker {
  readonly principal: Principal;
  readonly address: string | null;
}

/** Throws `forbidden` unless the principal is one of this app's admins. */
export function requireAdmin(principal: Principal): void {
  if (!isServerAdmin(principal)) throw forbidden("Only this app's admins manage people.");
}

/** Whether `userId` owns or runs a shared (not personal) organisation. */
async function runsSharedOrg(db: Db, userId: string): Promise<boolean> {
  const row = await tablesOf(db)
    .selectFrom('org_members')
    .innerJoin('orgs', 'orgs.id', 'org_members.org_id')
    .select('org_members.org_id')
    .where('org_members.user_id', '=', userId)
    .where('org_members.role_id', 'in', ['owner', 'admin'])
    .where('orgs.personal', '=', false)
    .executeTakeFirst();
  return row !== undefined;
}

interface PersonRow {
  readonly id: string;
  readonly email: string;
  readonly display_name: string;
  readonly disabled_at: Date | null;
  readonly created_at: Date;
  readonly admin: string | null;
  readonly password_hash: string | null;
}

const toPerson = (row: PersonRow): DirectoryPerson => ({
  id: row.id,
  displayName: row.display_name,
  email: row.email,
  admin: row.id === LOCAL_USER_ID || row.admin !== null,
  disabled: row.disabled_at !== null,
  owner: row.id === LOCAL_USER_ID,
  createdAt: row.created_at.toISOString(),
});

const people = (db: Db) =>
  tablesOf(db)
    .selectFrom('users')
    .leftJoin('server_admins', 'server_admins.user_id', 'users.id')
    .select([
      'users.id as id',
      'users.email as email',
      'users.display_name as display_name',
      'users.disabled_at as disabled_at',
      'users.created_at as created_at',
      'server_admins.user_id as admin',
      'users.password_hash as password_hash',
    ]);

/** One person, or `not_found`. */
async function personOr404(db: Db, userId: string): Promise<DirectoryPerson> {
  const row = await people(db).where('users.id', '=', userId).executeTakeFirst();
  if (row === undefined) throw notFound('That person');
  return toPerson(row);
}

/** Everyone: the owner first, then in the order they were added. */
export async function listPeople(db: Db, principal: Principal): Promise<DirectoryPersonList> {
  if (!isServerAdmin(principal) && !(await runsSharedOrg(db, principal.userId))) {
    throw forbidden("Only this app's admins and the owners and admins of a shared organisation see its people.");
  }
  const rows = await people(db).orderBy('users.created_at', 'asc').orderBy('users.id', 'asc').execute();
  // How each person signs in, and (accounts phase 5c) the AutoHUBs they come from: for this app's admins only (a
  // shared organisation's owner picks people, no more).
  const links = isServerAdmin(principal) ? await hubLinksOfPeople(db) : null;
  const list = rows.map((row): DirectoryPerson => {
    if (links === null) return toPerson(row);
    const hubs = links.get(row.id) ?? [];
    return {
      ...toPerson(row),
      signIn: { password: row.password_hash !== null, autohubLinks: hubs.length },
      ...(hubs.length === 0 ? {} : { hubs }),
    };
  });
  return { people: [...list.filter((person) => person.owner), ...list.filter((person) => !person.owner)] };
}

async function audit(
  db: Db,
  services: AppServices,
  asker: Asker,
  action: AuditAction,
  person: DirectoryPerson,
  details: Readonly<Record<string, unknown>> = {},
): Promise<void> {
  await services.hooks.recordAudit(db, {
    orgId: LOCAL_ORG_ID,
    action,
    actorId: asker.principal.userId,
    actorName: asker.principal.displayName,
    targetKind: 'member',
    targetId: person.id,
    targetLabel: person.email,
    ipAddress: asker.address,
    details,
  });
}

/** A new person's details, as `insertPerson` takes them. */
export interface NewPerson {
  readonly email: string;
  readonly displayName: string;
  /** The password's hash, made before the transaction; null: none yet (an account made at the AutoHUB welcome). */
  readonly passwordHash: string | null;
  /** Also one of this app's admins, granted by this person. */
  readonly adminGrantedBy?: string;
}

/**
 * The rows a new person is (every way one is made: an admin's `createPerson`, the AutoHUB welcome's new account,
 * accounts phase 4a): their row, a personal organisation (named after them) they own, and an admin row when asked.
 * 409 for a taken email (compared trimmed, in lower case), and before the install has its owner. Their id.
 */
export async function insertPerson(db: Db, now: Date, input: NewPerson): Promise<string> {
  const tables = tablesOf(db);
  const owner = await tables
    .selectFrom('users')
    .select('onboarding_completed_at')
    .where('id', '=', LOCAL_USER_ID)
    .executeTakeFirst();
  if (owner?.onboarding_completed_at == null) {
    throw conflict('This app has no owner yet: finish the first-run set-up before adding people.');
  }
  const email = input.email.trim();
  const displayName = input.displayName.trim();
  if (await emailTaken(db, email)) throw conflict('That email is already taken.');
  const id = randomUUID();
  try {
    await tables
      .insertInto('users')
      .values({
        id,
        email,
        email_normalized: email.toLowerCase(),
        display_name: displayName,
        password_hash: input.passwordHash,
        disabled_at: null,
        onboarding_completed_at: null,
        created_at: now,
        updated_at: now,
      })
      .execute();
  } catch (error) {
    if (isUniqueViolation(error, ['users.email_normalized'])) throw conflict('That email is already taken.');
    throw error;
  }
  const orgId = randomUUID();
  await tables
    .insertInto('orgs')
    .values({ id: orgId, name: displayName, personal: true, member_count: 1, created_at: now })
    .execute();
  await tables
    .insertInto('org_members')
    .values({ org_id: orgId, user_id: id, role_id: 'owner', created_at: now })
    .execute();
  if (input.adminGrantedBy !== undefined) {
    await tables
      .insertInto('server_admins')
      .values({ user_id: id, granted_by: input.adminGrantedBy, created_at: now })
      .execute();
  }
  return id;
}

/** Whether a person of this app has the email `email` (compared trimmed, in lower case). */
export async function emailTaken(db: Db, email: string): Promise<boolean> {
  const taken = await tablesOf(db)
    .selectFrom('users')
    .select('id')
    .where('email_normalized', '=', email.trim().toLowerCase())
    .executeTakeFirst();
  return taken !== undefined;
}

/**
 * Adds a person (admins only; the caller checked): `insertPerson` with the password's hash (`passwordHash`, made
 * before the transaction), then the audit entry.
 */
export async function createPerson(
  db: Db,
  services: AppServices,
  asker: Asker,
  input: CreatePersonRequest,
  passwordHash: string,
): Promise<DirectoryPerson> {
  const id = await insertPerson(db, services.now(), {
    email: input.email,
    displayName: input.displayName,
    passwordHash,
    ...(input.admin === true ? { adminGrantedBy: asker.principal.userId } : {}),
  });
  const person = await personOr404(db, id);
  await audit(db, services, asker, 'person.created', person, { admin: person.admin });
  return person;
}

/** What `updatePerson` changed that the LAN page must hear of. */
export interface PersonUpdate {
  readonly person: DirectoryPerson;
  /** They were disabled: their sign-ins end. */
  readonly disabled: boolean;
}

/** Changes a person (admins only; the caller checked), by this file's rules. */
export async function updatePerson(
  db: Db,
  services: AppServices,
  asker: Asker,
  userId: string,
  input: UpdatePersonRequest,
): Promise<PersonUpdate> {
  const before = await personOr404(db, userId);
  if (before.owner && input.disabled === true) throw conflict("The install's owner cannot be disabled.");
  if (before.owner && input.admin === false) throw conflict("The install's owner is always an admin.");
  if (input.disabled === true && userId === asker.principal.userId) throw conflict('You cannot disable yourself.');
  const tables = tablesOf(db);
  const now = services.now();
  const displayName = input.displayName?.trim();
  const disabling = input.disabled === true && !before.disabled;
  const enabling = input.disabled === false && before.disabled;
  if (displayName !== undefined || disabling || enabling) {
    await tables
      .updateTable('users')
      .set({
        updated_at: now,
        ...(displayName === undefined ? {} : { display_name: displayName }),
        ...(disabling ? { disabled_at: now } : {}),
        ...(enabling ? { disabled_at: null } : {}),
      })
      .where('id', '=', userId)
      .execute();
  }
  const promoting = input.admin === true && !before.admin;
  const demoting = input.admin === false && before.admin;
  if (promoting) {
    await tables
      .insertInto('server_admins')
      .values({ user_id: userId, granted_by: asker.principal.userId, created_at: now })
      .onConflict((oc) => oc.column('user_id').doNothing())
      .execute();
  }
  if (demoting) await tables.deleteFrom('server_admins').where('user_id', '=', userId).execute();
  const person = await personOr404(db, userId);
  const changed = {
    ...(displayName === undefined || displayName === before.displayName ? {} : { displayName: true }),
    ...(disabling || enabling ? { disabled: person.disabled } : {}),
    ...(promoting || demoting ? { admin: person.admin } : {}),
  };
  if (Object.keys(changed).length > 0) {
    await audit(db, services, asker, 'person.updated', person, changed);
    // Whatever holds their access open (the realtime socket) checks it again (disabled: closed).
    if (disabling || enabling || promoting || demoting) await services.hooks.accessChanged(db, [userId]);
  }
  return { person, disabled: disabling };
}

/**
 * An admin sets a person's password (the caller checked the admin); the owner's only by the owner (`setPassword`).
 */
export async function resetPassword(
  db: Db,
  services: AppServices,
  asker: Asker,
  userId: string,
  password: string,
): Promise<void> {
  if (userId === LOCAL_USER_ID && asker.principal.userId !== LOCAL_USER_ID) {
    throw forbidden("Only the install's owner sets their own password.");
  }
  const person = await personOr404(db, userId);
  await setPassword(db, services, userId, password);
  await audit(db, services, asker, 'person.passwordReset', person);
  await services.hooks.accessChanged(db, [userId]);
}

/** The person's stored password hash (null: they have none yet, the owner before onboarding). */
export async function passwordHashOf(db: Db, userId: string): Promise<string | null> {
  const row = await tablesOf(db)
    .selectFrom('users')
    .select('password_hash')
    .where('id', '=', userId)
    .executeTakeFirst();
  return row?.password_hash ?? null;
}

/** How the person `userId` signs in: a password or not, and every AutoHUB they are linked on. */
export async function signInMethodsOf(db: Db, userId: string): Promise<SignInMethods> {
  const password = (await passwordHashOf(db, userId)) !== null;
  const links = await hubSignInsOf(db, userId);
  return {
    password,
    autohub: links.map((link) => ({
      linkId: link.linkId,
      hubName: link.hubName,
      linkedAt: link.linkedAt.toISOString(),
      origin: link.origin,
    })),
  };
}

/**
 * The person asking removes their AutoHUB link `linkId` (in one transaction: the caller's is eager). 404 when they
 * are not linked there; 409 when it is their last way in (no password, no other link). Their methods after.
 */
export async function unlinkOwnAutohub(
  db: Db,
  services: AppServices,
  asker: Asker,
  linkId: string,
): Promise<SignInMethods> {
  const userId = asker.principal.userId;
  const methods = await signInMethodsOf(db, userId);
  if (!methods.autohub.some((link) => link.linkId === linkId)) throw notFound('That AutoHUB link');
  if (!methods.password && methods.autohub.length <= 1) {
    throw conflict('This AutoHUB is your only way in: set a password first, then unlink it.');
  }
  await unlinkHubPerson(db, linkId, userId);
  await audit(db, services, asker, 'account.hubUnlinked', await personOr404(db, userId), { linkId });
  return signInMethodsOf(db, userId);
}

/** A person changed their own password (the caller checked the current one). */
export async function changeOwnPassword(db: Db, services: AppServices, asker: Asker, password: string): Promise<void> {
  const person = await personOr404(db, asker.principal.userId);
  await setPassword(db, services, person.id, password);
  await audit(db, services, asker, 'person.passwordChanged', person);
}

/**
 * Stores the password as its argon2id hash: the owner's through the admin account's own setter
 * (core/auth/admin-account.ts, which also needs onboarding done). The hash is made before the first write, so the
 * transaction never holds the writer while it is computed.
 */
async function setPassword(db: Db, services: AppServices, userId: string, password: string): Promise<void> {
  const now = services.now();
  if (userId === LOCAL_USER_ID) {
    if (!(await setAdminPassword(db, userId, password, now))) {
      throw conflict('This app has no owner yet: finish the first-run set-up.');
    }
    return;
  }
  const passwordHash = await hashPassword(password);
  await tablesOf(db)
    .updateTable('users')
    .set({ password_hash: passwordHash, updated_at: now })
    .where('id', '=', userId)
    .execute();
}
