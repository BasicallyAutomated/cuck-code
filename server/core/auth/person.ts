/**
 * Who a request is, as a principal (accounts phase 2, 2026-12-02): `principalFor` builds it from the person's
 * row, the organisations they belong to (`org_members`, fixed roles) and whether they are one of this app's admins
 * (`server_admins`). It is the only builder core accepts (./principal.ts › `isKnownPerson`).
 *
 *  - An unknown or disabled person has no principal (the request is refused, 401).
 *  - The organisation is the one the device chose (`orgId`, owner decision: remembered per device) when the person is
 *    a member of it; else their personal organisation; else the first they joined; else none. A choice they are not a
 *    member of grants nothing, it is simply not taken.
 *  - The organisation's permissions are its fixed role's (`BUILT_IN_ROLE_PERMISSIONS`), never stored. It is `personal`
 *    when it is the person's own personal organisation (they own it): their Personal view.
 *  - An admin is a person in `server_admins`, and always the first person (LOCAL_USER_ID, the owner of this install):
 *    before onboarding writes their row, and whatever happens to it after.
 *  - The mode grants: an admin holds LOCAL_SERVER_CONTEXT's (Auto, never Bypass), as the one person did; anyone else
 *    holds none until a phase grants them.
 */
import type { Kysely } from 'kysely';
import { BUILT_IN_ROLE_PERMISSIONS, type BuiltInRoleId } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../db/database.ts';
import { knownPerson, LOCAL_SERVER_CONTEXT, LOCAL_SESSION_ID, LOCAL_USER_ID, type Principal } from './principal.ts';
import type { ServerPermission } from './permissions.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type PersonTables = {
  users: { id: string; email: string; display_name: string; disabled_at: Date | null };
  server_admins: { user_id: string; created_at: Date };
  org_members: { org_id: string; user_id: string; role_id: string; created_at: Date };
  orgs: { id: string; personal: boolean | number };
};

export interface PrincipalOptions {
  /** The organisation the device chose; honoured only for a member. */
  readonly orgId?: string | null;
  /** What stands for the session (a queued run's, an MCP connection's); default: this machine's. */
  readonly sessionId?: string;
  /** The last proof of identity; default: now (a request that just passed its guard). */
  readonly reauthAt?: Date;
}

const ROLES: ReadonlySet<string> = new Set(Object.keys(BUILT_IN_ROLE_PERMISSIONS));
const NO_MODES: ReadonlySet<ServerPermission> = new Set();

/** The principal of the person `userId`, or null when there is no such enabled person. */
export async function principalFor(
  db: Kysely<CoreTables>,
  userId: string,
  now: Date,
  options: PrincipalOptions = {},
): Promise<Principal | null> {
  const tables = db.$extendTables<PersonTables>();
  const user = await tables
    .selectFrom('users')
    .select(['email', 'display_name', 'disabled_at'])
    .where('id', '=', userId)
    .executeTakeFirst();
  // Unknown, or disabled: no principal.
  if (user === undefined) return null;
  if (user.disabled_at !== null) return null;
  const memberships = await tables
    .selectFrom('org_members')
    .innerJoin('orgs', 'orgs.id', 'org_members.org_id')
    .select(['org_members.org_id as orgId', 'org_members.role_id as roleId', 'orgs.personal as personal'])
    .where('org_members.user_id', '=', userId)
    .orderBy('org_members.created_at', 'asc')
    .execute();
  const usable = memberships.filter((membership) => ROLES.has(membership.roleId));
  const chosen =
    usable.find((membership) => membership.orgId === options.orgId) ??
    usable.find((membership) => Boolean(membership.personal)) ??
    usable[0];
  const admin =
    userId === LOCAL_USER_ID ||
    (await tables.selectFrom('server_admins').select('user_id').where('user_id', '=', userId).executeTakeFirst()) !==
      undefined;
  return knownPerson({
    userId,
    sessionId: options.sessionId ?? LOCAL_SESSION_ID,
    email: user.email,
    displayName: user.display_name,
    emailVerified: true,
    reauthAt: options.reauthAt ?? now,
    org:
      chosen === undefined
        ? null
        : {
            id: chosen.orgId,
            roleId: chosen.roleId,
            permissions: new Set(BUILT_IN_ROLE_PERMISSIONS[chosen.roleId as BuiltInRoleId]),
            // Their own personal organisation (they own it): the Personal view (./principal.ts › inPersonalView).
            personal: Boolean(chosen.personal) && chosen.roleId === 'owner',
          },
    server: admin ? { permissions: LOCAL_SERVER_CONTEXT.permissions, admin: true } : { permissions: NO_MODES },
  });
}

/**
 * Whether the person `userId` is one of this app's admins, read from the rows (a decision stored by id, a background
 * path with no principal): the first person always (as `principalFor` and ./principal.ts › `isServerAdmin` say);
 * anyone else while they have a `server_admins` row and are not disabled.
 */
export async function isServerAdminId(db: Kysely<CoreTables>, userId: string): Promise<boolean> {
  if (userId === LOCAL_USER_ID) return true;
  const row = await db
    .$extendTables<PersonTables>()
    .selectFrom('server_admins')
    .innerJoin('users', 'users.id', 'server_admins.user_id')
    .select('server_admins.user_id')
    .where('server_admins.user_id', '=', userId)
    .where('users.disabled_at', 'is', null)
    .executeTakeFirst();
  return row !== undefined;
}

/** This app's admins (`isServerAdminId`): the first person, then every other enabled one in the order made, once each. */
export async function serverAdminIds(db: Kysely<CoreTables>): Promise<readonly string[]> {
  const rows = await db
    .$extendTables<PersonTables>()
    .selectFrom('server_admins')
    .innerJoin('users', 'users.id', 'server_admins.user_id')
    .select('server_admins.user_id as userId')
    .where('users.disabled_at', 'is', null)
    .orderBy('server_admins.created_at', 'asc')
    .orderBy('server_admins.user_id', 'asc')
    .execute();
  return [...new Set([LOCAL_USER_ID, ...rows.map((row) => row.userId)])];
}

/**
 * The enabled members of the organisation `orgId` whose fixed role is one of `roles` (an approval's role assignee,
 * the organisation's owners and admins), in the order they joined.
 */
export async function orgMemberIds(
  db: Kysely<CoreTables>,
  orgId: string,
  roles: readonly string[],
): Promise<readonly string[]> {
  if (roles.length === 0) return [];
  const rows = await db
    .$extendTables<PersonTables>()
    .selectFrom('org_members')
    .innerJoin('users', 'users.id', 'org_members.user_id')
    .select('org_members.user_id as userId')
    .where('org_members.org_id', '=', orgId)
    .where('org_members.role_id', 'in', [...roles])
    .where('users.disabled_at', 'is', null)
    .orderBy('org_members.created_at', 'asc')
    .orderBy('org_members.user_id', 'asc')
    .execute();
  return rows.map((row) => row.userId);
}
