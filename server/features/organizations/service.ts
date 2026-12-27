/**
 * Organisations (accounts phase 2d, 2026-12-02; src/api/contract/organizations.ts). The rules:
 *  - anyone lists their own memberships (fixed roles only, as core/auth/person.ts › `principalFor` takes them) and
 *    the organisation this request resolved to (the device's `x-cuck-account` when they are a member);
 *  - only this app's admins make an organisation (decided 2026-12-02); its maker is its owner;
 *  - an organisation's members are listed to its members and to this app's admins; anyone else is answered 404, as
 *    if it were not there;
 *  - its owners and admins (and this app's admins) add, change and remove members, in fixed roles only; an admin may
 *    not give or take the owner role (only its owners or this app's admins may); its last owner can be neither
 *    demoted nor removed; a personal organisation takes no other members;
 *  - `orgs.member_count` is counted again from the rows after every change;
 *  - (accounts phase 5c) an organisation a paired AutoHUB's directory made for one of its businesses is listed with
 *    that hub (`hub`); the directory gives and ends its hub-given memberships itself (../app-link/hub-directory.ts),
 *    and members are still added here by hand.
 * Each change is audited in that organisation's log ('member.joined', 'member.roleChanged', 'member.removed'; the
 * archive's names; a new organisation is 'org.updated' with `created`), and the people it touches have their access
 * checked again (the realtime socket follows a role, or leaves an organisation they left).
 *
 * The membership routes run in an eager transaction (./module.ts): the last-owner check and the write are one step.
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import {
  BUILT_IN_ROLE_PERMISSIONS,
  type AuditAction,
  type BuiltInRoleId,
  type MyOrganization,
  type MyOrganizationList,
  type OrganizationMember,
  type OrganizationMemberList,
} from '../../../src/api/contract/index.ts';
import { isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { conflict, forbidden, notFound } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { directoryDb, hubOriginsOf } from '../app-link/hub-businesses.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type OrganizationTables = {
  users: { id: string; email: string; display_name: string; disabled_at: Date | null };
  orgs: { id: string; name: string; personal: boolean; member_count: number; created_at: Date };
  org_members: { org_id: string; user_id: string; role_id: string; created_at: Date };
};

type Db = Kysely<CoreTables>;
const tablesOf = (db: Db) => db.$extendTables<OrganizationTables>();

const ROLES: ReadonlySet<string> = new Set(Object.keys(BUILT_IN_ROLE_PERMISSIONS));
const isRole = (role: string): role is BuiltInRoleId => ROLES.has(role);
/** The roles that manage an organisation's members. */
const MANAGERS: ReadonlySet<string> = new Set(['owner', 'admin']);

/** Who asked, from where: what an audit entry records of the request. */
export interface Asker {
  readonly principal: Principal;
  readonly address: string | null;
}

/** The asking person's organisations, and the one this request acts in. */
export async function listMine(db: Db, principal: Principal): Promise<MyOrganizationList> {
  const rows = await tablesOf(db)
    .selectFrom('org_members')
    .innerJoin('orgs', 'orgs.id', 'org_members.org_id')
    .select(['orgs.id as id', 'orgs.name as name', 'orgs.personal as personal', 'org_members.role_id as roleId'])
    .where('org_members.user_id', '=', principal.userId)
    .orderBy('org_members.created_at', 'asc')
    .orderBy('orgs.id', 'asc')
    .execute();
  // Accounts phase 5c: the AutoHUB each business's organisation comes from (../app-link/hub-businesses.ts).
  const hubs = await hubOriginsOf(
    db,
    rows.map((row) => row.id),
  );
  const organizations: MyOrganization[] = [];
  for (const row of rows) {
    if (isRole(row.roleId)) {
      const hub = hubs.get(row.id) ?? null;
      organizations.push({ id: row.id, name: row.name, personal: row.personal, roleId: row.roleId, hub });
    }
  }
  return { organizations, currentId: principal.org?.id ?? null };
}

/**
 * The rows a new shared organisation is (every way one is made: an admin's `createOrganization`, a hub's business,
 * accounts phase 5c ../app-link/hub-directory.ts): its row and, with an owner, their membership. Nothing here checks
 * who may: the callers do. Its id.
 */
export async function insertOrganization(
  db: Db,
  now: Date,
  input: { readonly name: string; readonly ownerId: string | null },
): Promise<string> {
  const tables = tablesOf(db);
  const id = randomUUID();
  const owner = input.ownerId;
  await tables
    .insertInto('orgs')
    .values({ id, name: input.name, personal: false, member_count: owner === null ? 0 : 1, created_at: now })
    .execute();
  if (owner !== null) {
    await tables
      .insertInto('org_members')
      .values({ org_id: id, user_id: owner, role_id: 'owner', created_at: now })
      .execute();
  }
  return id;
}

/** A new shared organisation (this app's admins only); its maker is its owner. */
export async function createOrganization(
  db: Db,
  services: AppServices,
  asker: Asker,
  name: string,
): Promise<MyOrganization> {
  if (!isServerAdmin(asker.principal)) throw forbidden("Only this app's admins make organisations.");
  const trimmed = name.trim();
  const id = await insertOrganization(db, services.now(), { name: trimmed, ownerId: asker.principal.userId });
  const org: MyOrganization = { id, name: trimmed, personal: false, roleId: 'owner', hub: null };
  await services.hooks.recordAudit(db, {
    orgId: org.id,
    action: 'org.updated',
    actorId: asker.principal.userId,
    actorName: asker.principal.displayName,
    targetKind: 'org',
    targetId: org.id,
    targetLabel: org.name,
    ipAddress: asker.address,
    details: { created: true },
  });
  await services.hooks.accessChanged(db, [asker.principal.userId]);
  return org;
}

/** An organisation as the asking person sees it: 404 when it is not there or they may not see it. */
interface Seen {
  readonly id: string;
  readonly name: string;
  readonly personal: boolean;
  /** The asker's role in it (null: not a member, one of this app's admins). */
  readonly role: string | null;
  readonly appAdmin: boolean;
}

async function seen(db: Db, principal: Principal, orgId: string): Promise<Seen> {
  const tables = tablesOf(db);
  const org = await tables
    .selectFrom('orgs')
    .select(['id', 'name', 'personal'])
    .where('id', '=', orgId)
    .executeTakeFirst();
  const membership = await tables
    .selectFrom('org_members')
    .select('role_id')
    .where('org_id', '=', orgId)
    .where('user_id', '=', principal.userId)
    .executeTakeFirst();
  const role = membership !== undefined && isRole(membership.role_id) ? membership.role_id : null;
  const appAdmin = isServerAdmin(principal);
  if (org === undefined || (role === null && !appAdmin)) throw notFound('That organisation');
  return { id: org.id, name: org.name, personal: org.personal, role, appAdmin };
}

/** The organisation, when the asker may manage its members (its owners and admins, this app's admins). */
async function managed(db: Db, principal: Principal, orgId: string): Promise<Seen> {
  const org = await seen(db, principal, orgId);
  if (!org.appAdmin && (org.role === null || !MANAGERS.has(org.role))) {
    throw forbidden("Only the organisation's owners and admins manage its members.");
  }
  return org;
}

/** Whether the asker may give or take the owner role here: its owners and this app's admins. */
const mayTouchOwners = (org: Seen): boolean => org.appAdmin || org.role === 'owner';

/**
 * The organisation's members, in the order they joined; each says whether its organisation's AutoHUB gave the
 * membership (accounts phase 5: `hub_memberships`, ../app-link/hub-businesses.ts), which its directory keeps in step.
 */
async function membersOf(db: Db, orgId: string): Promise<OrganizationMemberList> {
  const rows = await tablesOf(db)
    .selectFrom('org_members')
    .innerJoin('users', 'users.id', 'org_members.user_id')
    .select([
      'users.id as userId',
      'users.display_name as displayName',
      'users.email as email',
      'users.disabled_at as disabledAt',
      'org_members.role_id as roleId',
    ])
    .where('org_members.org_id', '=', orgId)
    .orderBy('org_members.created_at', 'asc')
    .orderBy('users.id', 'asc')
    .execute();
  const given = await directoryDb(db)
    .selectFrom('hub_memberships')
    .select('user_id')
    .where('org_id', '=', orgId)
    .execute();
  const fromHub = new Set(given.map((row) => row.user_id));
  const members: OrganizationMember[] = [];
  for (const row of rows) {
    if (!isRole(row.roleId)) continue;
    members.push({
      userId: row.userId,
      displayName: row.displayName,
      email: row.email,
      roleId: row.roleId,
      disabled: row.disabledAt !== null,
      fromHub: fromHub.has(row.userId),
    });
  }
  return { members };
}

/** An organisation's members (to its members and this app's admins). */
export async function listMembers(db: Db, principal: Principal, orgId: string): Promise<OrganizationMemberList> {
  await seen(db, principal, orgId);
  return membersOf(db, orgId);
}

/** `orgs.member_count` from the rows (the hub's directory counts again with it too, ../app-link/hub-businesses.ts). */
export async function recountMembers(db: Db, orgId: string): Promise<void> {
  const tables = tablesOf(db);
  const row = await tables
    .selectFrom('org_members')
    .select((eb) => eb.fn.countAll<number>().as('count'))
    .where('org_id', '=', orgId)
    .executeTakeFirstOrThrow();
  await tables.updateTable('orgs').set({ member_count: row.count }).where('id', '=', orgId).execute();
}

async function ownerCount(db: Db, orgId: string): Promise<number> {
  const row = await tablesOf(db)
    .selectFrom('org_members')
    .select((eb) => eb.fn.countAll<number>().as('count'))
    .where('org_id', '=', orgId)
    .where('role_id', '=', 'owner')
    .executeTakeFirstOrThrow();
  return row.count;
}

async function memberRole(db: Db, orgId: string, userId: string): Promise<string> {
  const row = await tablesOf(db)
    .selectFrom('org_members')
    .select('role_id')
    .where('org_id', '=', orgId)
    .where('user_id', '=', userId)
    .executeTakeFirst();
  if (row === undefined) throw notFound('That member');
  return row.role_id;
}

async function audit(
  db: Db,
  services: AppServices,
  asker: Asker,
  orgId: string,
  action: AuditAction,
  person: { readonly id: string; readonly email: string },
  details: Readonly<Record<string, unknown>>,
): Promise<void> {
  await services.hooks.recordAudit(db, {
    orgId,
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

async function personOr404(db: Db, userId: string): Promise<{ id: string; email: string; disabled: boolean }> {
  const row = await tablesOf(db)
    .selectFrom('users')
    .select(['id', 'email', 'disabled_at'])
    .where('id', '=', userId)
    .executeTakeFirst();
  if (row === undefined) throw notFound('That person');
  return { id: row.id, email: row.email, disabled: row.disabled_at !== null };
}

/** Adds a person to an organisation, by this file's rules. */
export async function addMember(
  db: Db,
  services: AppServices,
  asker: Asker,
  orgId: string,
  input: { readonly userId: string; readonly roleId: BuiltInRoleId },
): Promise<OrganizationMemberList> {
  const org = await managed(db, asker.principal, orgId);
  if (org.personal) throw conflict('A personal organisation has only its owner.');
  if (input.roleId === 'owner' && !mayTouchOwners(org)) throw forbidden('Only an owner gives the owner role.');
  const person = await personOr404(db, input.userId);
  if (person.disabled) throw conflict('That person is disabled.');
  const already = await tablesOf(db)
    .selectFrom('org_members')
    .select('user_id')
    .where('org_id', '=', orgId)
    .where('user_id', '=', person.id)
    .executeTakeFirst();
  if (already !== undefined) throw conflict('That person is already a member.');
  await tablesOf(db)
    .insertInto('org_members')
    .values({ org_id: orgId, user_id: person.id, role_id: input.roleId, created_at: services.now() })
    .execute();
  await recountMembers(db, orgId);
  await audit(db, services, asker, orgId, 'member.joined', person, { roleId: input.roleId });
  await services.hooks.accessChanged(db, [person.id]);
  return membersOf(db, orgId);
}

/** Changes a member's role, by this file's rules. */
export async function updateMember(
  db: Db,
  services: AppServices,
  asker: Asker,
  orgId: string,
  userId: string,
  roleId: BuiltInRoleId,
): Promise<OrganizationMemberList> {
  const org = await managed(db, asker.principal, orgId);
  const from = await memberRole(db, orgId, userId);
  if ((from === 'owner' || roleId === 'owner') && !mayTouchOwners(org)) {
    throw forbidden('Only an owner gives or takes the owner role.');
  }
  if (from === roleId) return membersOf(db, orgId);
  if (from === 'owner' && (await ownerCount(db, orgId)) === 1) {
    throw conflict('An organisation keeps at least one owner.');
  }
  await tablesOf(db)
    .updateTable('org_members')
    .set({ role_id: roleId })
    .where('org_id', '=', orgId)
    .where('user_id', '=', userId)
    .execute();
  const person = await personOr404(db, userId);
  await audit(db, services, asker, orgId, 'member.roleChanged', person, { from, to: roleId });
  await services.hooks.accessChanged(db, [userId]);
  return membersOf(db, orgId);
}

/** Removes a member, by this file's rules. */
export async function removeMember(
  db: Db,
  services: AppServices,
  asker: Asker,
  orgId: string,
  userId: string,
): Promise<OrganizationMemberList> {
  const org = await managed(db, asker.principal, orgId);
  const role = await memberRole(db, orgId, userId);
  if (role === 'owner' && !mayTouchOwners(org)) throw forbidden('Only an owner removes an owner.');
  if (role === 'owner' && (await ownerCount(db, orgId)) === 1) {
    throw conflict('An organisation keeps at least one owner.');
  }
  const person = await personOr404(db, userId);
  await tablesOf(db).deleteFrom('org_members').where('org_id', '=', orgId).where('user_id', '=', userId).execute();
  await recountMembers(db, orgId);
  await audit(db, services, asker, orgId, 'member.removed', person, { roleId: role });
  await services.hooks.accessChanged(db, [userId]);
  return membersOf(db, orgId);
}
