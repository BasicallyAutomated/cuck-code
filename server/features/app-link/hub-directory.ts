/**
 * The hub's directory here (accounts phase 5c; link 2.12 `directory` frames, packages/sdk/src/hub/app-link/
 * hub-directory.ts). The owner's rules (2026-12-01, details 2026-12-06):
 *  - each business is an organisation (./hub-businesses.ts): a new one, not personal and with no owner, named after the
 *    business (cut to 80 characters); a renamed business renames it; a business gone from the directory loses its row
 *    and the memberships the hub gave in it, and its organisation stays (an ordinary one). The same hub's business
 *    coming back (to the directory, or with the hub paired again under a new link id) gets that SAME organisation back,
 *    renamed (`hub_business_history`, by the hub's address; another address's business of the same id never does);
 *  - each person listed gets a password-less account before their first visit (a `synced` hub person, ./hub-people.ts),
 *    made as an admin's new person is (../directory/service.ts › insertPerson), never an admin: EXCEPT when the hub
 *    gives no email or the address already belongs to a person here. Never merged: they link at the welcome
 *    (./hub-welcome.ts), and get their businesses at once (`applyHubDirectoryTo`);
 *  - every person mapped on the link (synced, or created or linked at the welcome) is in the organisations of the
 *    businesses listing them: `admin` where the hub marks them `manage`, else `member`; a role changed at the hub
 *    follows, and a business no longer listing them ends the membership the hub gave (./hub-directory-plan.ts). A
 *    membership made here is never touched.
 * A frame is applied in one transaction, after the link's earlier frames (`syncHubDirectory` chains them), and reads
 * and writes that link's rows only: hub A's directory never touches hub B's organisations or people. A malformed frame
 * changes nothing. The last good frame of each pairing is kept in memory (by its install: a later pairing that takes
 * the same link id never sees it). Unpairing ends the memberships and keeps the rest (./hub-businesses.ts ›
 * releaseHubDirectory).
 */
import type { Kysely } from 'kysely';
import { checkHubDirectoryFrame, type AppLinkHubDirectoryFrame } from '../../../packages/sdk/src/hub/app-link/index.ts';
import { LOCAL_ORG_ID } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { transaction } from '../../core/db/tenancy.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { emailTaken, insertPerson } from '../directory/service.ts';
import { insertOrganization, recountMembers } from '../organizations/service.ts';
import { detachedOrgOf, directoryDb, releaseHubMemberships, rememberBusinessOrg } from './hub-businesses.ts';
import { hubRoleOf, planMemberships, type ClaimedBusiness, type CurrentMembership } from './hub-directory-plan.ts';
import { hubPersonName, linkHubPerson, restoreHubPerson, type HubPeopleTables } from './hub-people.ts';
import { loadLink, type StoredLink } from './repo.ts';

type Db = Kysely<CoreTables>;
const tablesOf = (db: Db) => directoryDb(db).$extendTables<Pick<HubPeopleTables, 'hub_people'>>();

/** The longest organisation name (the `orgs.name` column's bound). */
const ORG_NAME_MAX = 80;

/** An organisation's name from its business's: cut to 80 characters, never empty. */
export function orgNameOf(name: string): string {
  const cut = Array.from(name.trim()).slice(0, ORG_NAME_MAX).join('').trim();
  return cut === '' ? 'AutoHUB business' : cut;
}

/** A person of the frame, once (their first listing's name and email), and every business listing them. */
interface Listed {
  readonly name: string;
  readonly email: string | null;
  readonly claimed: ClaimedBusiness[];
}

function peopleOf(frame: AppLinkHubDirectoryFrame): ReadonlyMap<string, Listed> {
  const people = new Map<string, Listed>();
  for (const business of frame.businesses) {
    for (const person of business.people) {
      let listed = people.get(person.personId);
      if (listed === undefined) {
        listed = { name: person.name, email: person.email, claimed: [] };
        people.set(person.personId, listed);
      }
      listed.claimed.push({ businessId: business.id, role: hubRoleOf(person.manage) });
    }
  }
  return people;
}

/** What a frame changed: whose access, and which organisations' members. */
interface Touched {
  readonly users: Set<string>;
  readonly orgs: Set<string>;
}

/** Each business's organisation: made, renamed, or (gone from the frame) let go. Business id → organisation id. */
async function keepBusinesses(
  db: Db,
  now: Date,
  link: StoredLink,
  frame: AppLinkHubDirectoryFrame,
  touched: Touched,
): Promise<ReadonlyMap<string, string>> {
  const linkId = link.id;
  const tables = tablesOf(db);
  const rows = await tables
    .selectFrom('hub_businesses')
    .select(['business_id', 'org_id', 'name'])
    .where('link_id', '=', linkId)
    .execute();
  const known = new Map(rows.map((row) => [row.business_id, row]));
  const orgOf = new Map<string, string>();
  for (const business of frame.businesses) {
    const row = known.get(business.id);
    if (row === undefined) {
      // The same hub's business back (it left the directory, or the hub was paired again): its same organisation,
      // renamed to its name now. Else a new one, remembered by the hub's address.
      const kept = await detachedOrgOf(db, link.hub_url, business.id);
      const orgId = kept ?? (await insertOrganization(db, now, { name: orgNameOf(business.name), ownerId: null }));
      if (kept === undefined) await rememberBusinessOrg(db, link.hub_url, business.id, orgId);
      else
        await tables
          .updateTable('orgs')
          .set({ name: orgNameOf(business.name) })
          .where('id', '=', orgId)
          .execute();
      await tables
        .insertInto('hub_businesses')
        .values({ link_id: linkId, business_id: business.id, org_id: orgId, name: business.name })
        .execute();
      orgOf.set(business.id, orgId);
      continue;
    }
    orgOf.set(business.id, row.org_id);
    if (row.name === business.name) continue;
    await tables
      .updateTable('hub_businesses')
      .set({ name: business.name })
      .where('link_id', '=', linkId)
      .where('business_id', '=', business.id)
      .execute();
    await tables
      .updateTable('orgs')
      .set({ name: orgNameOf(business.name) })
      .where('id', '=', row.org_id)
      .execute();
  }
  for (const row of rows) {
    if (orgOf.has(row.business_id)) continue;
    const released = await releaseHubMemberships(db, { linkId, businessId: row.business_id });
    for (const userId of released.userIds) touched.users.add(userId);
    for (const orgId of released.orgIds) touched.orgs.add(orgId);
    await tables
      .deleteFrom('hub_businesses')
      .where('link_id', '=', linkId)
      .where('business_id', '=', row.business_id)
      .execute();
  }
  return orgOf;
}

/** The password-less accounts of the people listed who have none on this link (never one for a taken address). */
async function makeAccounts(
  db: Db,
  services: AppServices,
  link: StoredLink,
  people: ReadonlyMap<string, Listed>,
): Promise<void> {
  const now = services.now();
  const mapped = await tablesOf(db).selectFrom('hub_people').select('subject').where('link_id', '=', link.id).execute();
  const known = new Set(mapped.map((row) => row.subject));
  for (const [subject, person] of people) {
    // The same hub paired again: who they were before (./hub-people.ts › restoreHubPerson), never a new account.
    if (!known.has(subject) && (await restoreHubPerson(db, link.id, subject, now)) !== undefined) continue;
    const email = person.email;
    // No email, or an address someone here has: no account; they link at the welcome. Never merged.
    if (known.has(subject) || email === null || (await emailTaken(db, email))) continue;
    let userId: string;
    try {
      userId = await insertPerson(db, now, {
        email,
        displayName: hubPersonName(person.name, email),
        passwordHash: null,
      });
    } catch (error) {
      // Refused before anything was written (the install has no owner yet): no account is made now.
      if (error instanceof HttpError && error.code === 'conflict') return;
      throw error;
    }
    await linkHubPerson(db, { linkId: link.id, subject, userId }, 'synced', now);
    await services.hooks.recordAudit(db, {
      orgId: LOCAL_ORG_ID,
      action: 'account.hubCreated',
      actorId: userId,
      actorName: link.hub_name,
      targetKind: 'member',
      targetId: userId,
      targetLabel: email,
      ipAddress: null,
      details: { hub: link.hub_name, subject, synced: true },
    });
  }
}

/**
 * The memberships of every person mapped on the link (or only `onlyUserId`), by the plan: joined with the hub's
 * role, changed to it, or ended. `orgOf`: the link's businesses and their organisations now.
 */
async function keepMemberships(
  db: Db,
  now: Date,
  linkId: string,
  orgOf: ReadonlyMap<string, string>,
  people: ReadonlyMap<string, Listed>,
  touched: Touched,
  onlyUserId?: string,
): Promise<void> {
  const tables = tablesOf(db);
  let mappedQuery = tables.selectFrom('hub_people').select(['subject', 'user_id']).where('link_id', '=', linkId);
  let givenQuery = tables
    .selectFrom('hub_memberships')
    .select(['user_id', 'business_id as businessId', 'org_id as orgId'])
    .where('link_id', '=', linkId);
  let heldQuery = tables
    .selectFrom('org_members')
    .innerJoin('hub_people', 'hub_people.user_id', 'org_members.user_id')
    .select(['org_members.user_id as user_id', 'org_members.org_id as orgId', 'org_members.role_id as roleId'])
    .where('hub_people.link_id', '=', linkId);
  if (onlyUserId !== undefined) {
    mappedQuery = mappedQuery.where('user_id', '=', onlyUserId);
    givenQuery = givenQuery.where('user_id', '=', onlyUserId);
    heldQuery = heldQuery.where('org_members.user_id', '=', onlyUserId);
  }
  const mapped = await mappedQuery.execute();
  const group = <T extends { readonly user_id: string }>(rows: readonly T[]) => {
    const byUser = new Map<string, T[]>();
    for (const row of rows) byUser.set(row.user_id, [...(byUser.get(row.user_id) ?? []), row]);
    return byUser;
  };
  const given = group(await givenQuery.execute());
  const held = group<CurrentMembership & { readonly user_id: string }>(await heldQuery.execute());
  const mappings = [...orgOf].map(([businessId, orgId]) => ({ businessId, orgId }));
  for (const { subject, user_id: userId } of mapped) {
    const plan = planMemberships({
      claimed: people.get(subject)?.claimed ?? [],
      mappings,
      given: given.get(userId) ?? [],
      memberOf: held.get(userId) ?? [],
    });
    for (const membership of plan.leave) {
      const released = await releaseHubMemberships(db, { linkId, userId, businessId: membership.businessId });
      for (const orgId of released.orgIds) touched.orgs.add(orgId);
    }
    for (const membership of plan.change) {
      await tables
        .updateTable('org_members')
        .set({ role_id: membership.role })
        .where('org_id', '=', membership.orgId)
        .where('user_id', '=', userId)
        .execute();
    }
    for (const membership of plan.join) {
      await tables
        .insertInto('org_members')
        .values({ org_id: membership.orgId, user_id: userId, role_id: membership.role, created_at: now })
        .execute();
      await tables
        .insertInto('hub_memberships')
        .values({ link_id: linkId, business_id: membership.businessId, org_id: membership.orgId, user_id: userId })
        .execute();
      touched.orgs.add(membership.orgId);
    }
    if (plan.leave.length + plan.change.length + plan.join.length > 0) touched.users.add(userId);
  }
}

/** Counts again and has access checked again for what changed (in the caller's transaction). */
async function settle(db: Db, services: AppServices, touched: Touched): Promise<void> {
  for (const orgId of touched.orgs) await recountMembers(db, orgId);
  await services.hooks.accessChanged(db, [...touched.users]);
}

const LATEST = new WeakMap<
  AppServices,
  Map<string, { readonly installId: string; readonly frame: AppLinkHubDirectoryFrame }>
>();

/** Applies one well-formed frame of the link `linkId` (nothing when the link is gone), in one transaction. */
export async function applyHubDirectory(
  services: AppServices,
  linkId: string,
  frame: AppLinkHubDirectoryFrame,
): Promise<void> {
  await transaction(services.db, async (trx) => {
    const link = await loadLink(trx, linkId);
    if (link === undefined) return;
    let latest = LATEST.get(services);
    if (latest === undefined) {
      latest = new Map();
      LATEST.set(services, latest);
    }
    latest.set(linkId, { installId: link.install_id, frame });
    const now = services.now();
    const touched: Touched = { users: new Set(), orgs: new Set() };
    const people = peopleOf(frame);
    const orgOf = await keepBusinesses(trx, now, link, frame, touched);
    await makeAccounts(trx, services, link, people);
    await keepMemberships(trx, now, linkId, orgOf, people, touched);
    await settle(trx, services, touched);
  });
}

/**
 * A person was just mapped on `link` (the welcome's create or link, in its transaction `db`): the link's last frame
 * applies to them at once, over the businesses it already made. Nothing when no frame came from this pairing yet.
 */
export async function applyHubDirectoryTo(
  db: Db,
  services: AppServices,
  link: StoredLink,
  userId: string,
): Promise<void> {
  const latest = LATEST.get(services)?.get(link.id);
  if (latest?.installId !== link.install_id) return;
  const rows = await tablesOf(db)
    .selectFrom('hub_businesses')
    .select(['business_id', 'org_id'])
    .where('link_id', '=', link.id)
    .execute();
  const orgOf = new Map(rows.map((row) => [row.business_id, row.org_id]));
  const touched: Touched = { users: new Set(), orgs: new Set() };
  await keepMemberships(db, services.now(), link.id, orgOf, peopleOf(latest.frame), touched, userId);
  await settle(db, services, touched);
}

const chains = new WeakMap<AppServices, Map<string, Promise<void>>>();

/**
 * A `directory` frame from the link `linkId`'s hub: checked (a malformed one is refused whole and changes nothing),
 * then applied after the link's earlier frames. A failure is logged; the hub's next frame tries again.
 */
export function syncHubDirectory(services: AppServices, linkId: string, frame: unknown): Promise<void> {
  const check = checkHubDirectoryFrame(frame);
  if (!check.ok) {
    services.log.warn({ linkId, reason: check.message }, 'app link: a malformed directory frame was refused');
    return Promise.resolve();
  }
  let perLink = chains.get(services);
  if (perLink === undefined) {
    perLink = new Map();
    chains.set(services, perLink);
  }
  const next = (perLink.get(linkId) ?? Promise.resolve())
    .then(() => applyHubDirectory(services, linkId, check.frame))
    .catch((error: unknown) => {
      services.log.warn({ err: error, linkId }, 'app link: the hub’s directory could not be applied');
    });
  perLink.set(linkId, next);
  return next;
}

/** Resolves once the link's frames handed to `syncHubDirectory` so far are applied (a proof waits on it). */
export const hubDirectorySettled = (services: AppServices, linkId: string): Promise<void> =>
  chains.get(services)?.get(linkId) ?? Promise.resolve();

/** The link was unpaired: its last frame is forgotten here (its rows went with ./repo.ts › wipeLink). */
export async function forgetHubDirectory(services: AppServices, linkId: string): Promise<void> {
  await hubDirectorySettled(services, linkId);
  LATEST.get(services)?.delete(linkId);
}
