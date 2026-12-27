/**
 * Which person of this app each AutoHUB person is (accounts phase 4a, 2026-12-04; ./migrations/0009_hub_people.sql).
 * From link 2.11 the hub vouches for the person a page tunnel is for (`viewer.subject`, packages/sdk/src/hub/app-link/
 * worker-tunnel.ts); the page door (./page-identity.ts) answers that page as the person a row here names, and as nobody
 * but the welcome (./hub-welcome.ts) while there is no row.
 *
 * Rows are made by the person's explicit choice at the welcome (a new account, or an existing one proved by its
 * password), or (accounts phase 5c, ./hub-directory.ts) with the new password-less account the hub's directory made
 * for an address no account here has; never by matching an email. One hub person per app person on a link, and an app
 * person may be linked on several links (accounts phase 4b). Nothing here checks who may: the callers do.
 */
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { isUniqueViolation } from '../../core/db/errors.ts';
import { conflict } from '../../core/errors.ts';

/**
 * How a row came to be: a new account made for the hub person at the welcome, an existing one they proved there, or
 * (accounts phase 5c, ./hub-directory.ts) a password-less account the hub's directory made for them before their
 * first visit.
 */
export type HubPersonOrigin = 'created' | 'linked' | 'synced';

/** The longest display name (an organisation's name is its owner's, 1..80 characters). */
const NAME_MAX = 80;

/** A new person's name from the hub: its name, else their address's local part; at most NAME_MAX characters. */
export function hubPersonName(name: string, email: string): string {
  const trimmed = name.trim();
  const chosen = trimmed === '' ? (email.split('@')[0] ?? email) : trimmed;
  const cut = Array.from(chosen).slice(0, NAME_MAX).join('').trim();
  return cut === '' ? 'AutoHUB' : cut;
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type HubPeopleTables = {
  hub_people: { link_id: string; subject: string; user_id: string; origin: HubPersonOrigin; linked_at: Date };
  users: { id: string; disabled_at: Date | null };
  app_links: { id: string; hub_name: string; hub_url: string };
  /** Accounts phase 5c (./migrations/0014): who each hub person was, by the hub's address; outlives unpairing. */
  hub_people_history: { hub_url: string; subject: string; user_id: string; origin: HubPersonOrigin; unlinked: number };
};

export interface HubPerson {
  readonly linkId: string;
  readonly subject: string;
  readonly userId: string;
  readonly origin: HubPersonOrigin;
  readonly linkedAt: Date;
}

/** A mapped hub person and whether their app person is disabled now. */
export interface MappedHubPerson extends HubPerson {
  readonly disabled: boolean;
}

type Db = Kysely<CoreTables>;
const tablesOf = (db: Db) => db.$extendTables<HubPeopleTables>();

const hubPersonOf = (row: {
  link_id: string;
  subject: string;
  user_id: string;
  origin: HubPersonOrigin;
  linked_at: Date;
}): HubPerson => ({
  linkId: row.link_id,
  subject: row.subject,
  userId: row.user_id,
  origin: row.origin,
  linkedAt: row.linked_at,
});

/** The app person the hub person `subject` of `linkId` is (and whether they are disabled), or undefined. */
export async function findHubPerson(db: Db, linkId: string, subject: string): Promise<MappedHubPerson | undefined> {
  const row = await tablesOf(db)
    .selectFrom('hub_people')
    .innerJoin('users', 'users.id', 'hub_people.user_id')
    .select([
      'hub_people.link_id as link_id',
      'hub_people.subject as subject',
      'hub_people.user_id as user_id',
      'hub_people.origin as origin',
      'hub_people.linked_at as linked_at',
      'users.disabled_at as disabled_at',
    ])
    .where('hub_people.link_id', '=', linkId)
    .where('hub_people.subject', '=', subject)
    .executeTakeFirst();
  return row === undefined ? undefined : { ...hubPersonOf(row), disabled: row.disabled_at !== null };
}

/**
 * Links the hub person `subject` of `linkId` to the app person `userId`. 409 when that hub person is already linked,
 * or that app person already is on `linkId` (to another hub person): the table's keys decide, so two racing choices
 * cannot both win.
 */
export async function linkHubPerson(
  db: Db,
  link: { readonly linkId: string; readonly subject: string; readonly userId: string },
  origin: HubPersonOrigin,
  now: Date,
): Promise<HubPerson> {
  const row = { link_id: link.linkId, subject: link.subject, user_id: link.userId, origin, linked_at: now };
  try {
    await tablesOf(db).insertInto('hub_people').values(row).execute();
  } catch (error) {
    if (isUniqueViolation(error, ['hub_people.link_id', 'hub_people.user_id'])) {
      throw conflict('That account is already linked to another AutoHUB person on this hub.');
    }
    if (isUniqueViolation(error)) throw conflict('You are already linked to an account here.');
    throw error;
  }
  // Remembered by the hub's address, so the same hub paired again knows them again (`restoreHubPerson`).
  const hub = await hubUrlOf(db, link.linkId);
  if (hub !== undefined) {
    const remembered = { user_id: link.userId, origin, unlinked: 0 };
    await tablesOf(db)
      .insertInto('hub_people_history')
      .values({ hub_url: hub, subject: link.subject, ...remembered })
      .onConflict((oc) => oc.columns(['hub_url', 'subject']).doUpdateSet(remembered))
      .execute();
  }
  return hubPersonOf(row);
}

const hubUrlOf = async (db: Db, linkId: string): Promise<string | undefined> =>
  (await tablesOf(db).selectFrom('app_links').select('hub_url').where('id', '=', linkId).executeTakeFirst())?.hub_url;

/**
 * Accounts phase 5c: the hub person `subject` has no row on `linkId`, but the hub at that link's ADDRESS mapped them
 * before (it was unpaired, and paired again under a new link id): the same person again, as they were (synced,
 * created or linked), so they need no welcome and no second link. Never another address's; never someone who removed
 * that link on purpose (`unlinkHubPerson`); never when that person is mapped on the link already. A disabled person is
 * mapped back and stays refused where they are. The mapping now (with whether they are disabled), or undefined.
 */
export async function restoreHubPerson(
  db: Db,
  linkId: string,
  subject: string,
  now: Date,
): Promise<MappedHubPerson | undefined> {
  const hub = await hubUrlOf(db, linkId);
  if (hub === undefined) return undefined;
  const tables = tablesOf(db);
  const known = await tables
    .selectFrom('hub_people_history')
    .select(['user_id', 'origin'])
    .where('hub_url', '=', hub)
    .where('subject', '=', subject)
    .where('unlinked', '=', 0)
    .executeTakeFirst();
  if (known === undefined) return undefined;
  await tables
    .insertInto('hub_people')
    .values({ link_id: linkId, subject, user_id: known.user_id, origin: known.origin, linked_at: now })
    .onConflict((oc) => oc.doNothing())
    .execute();
  const mapped = await findHubPerson(db, linkId, subject);
  return mapped?.userId === known.user_id ? mapped : undefined;
}

/**
 * Unlinks the app person `userId` from `linkId`; whether there was a row. On purpose: that hub (by its address) never
 * maps them back by itself (`restoreHubPerson`), until they link again.
 */
export async function unlinkHubPerson(db: Db, linkId: string, userId: string): Promise<boolean> {
  const hub = await hubUrlOf(db, linkId);
  if (hub !== undefined) {
    await tablesOf(db)
      .updateTable('hub_people_history')
      .set({ unlinked: 1 })
      .where('hub_url', '=', hub)
      .where('user_id', '=', userId)
      .execute();
  }
  const result = await tablesOf(db)
    .deleteFrom('hub_people')
    .where('link_id', '=', linkId)
    .where('user_id', '=', userId)
    .executeTakeFirst();
  return Number(result.numDeletedRows) > 0;
}

/** Every link of the app person `userId`, oldest first. */
export async function hubLinksOf(db: Db, userId: string): Promise<readonly HubPerson[]> {
  const rows = await tablesOf(db)
    .selectFrom('hub_people')
    .select(['link_id', 'subject', 'user_id', 'origin', 'linked_at'])
    .where('user_id', '=', userId)
    .orderBy('linked_at', 'asc')
    .orderBy('link_id', 'asc')
    .execute();
  return rows.map(hubPersonOf);
}

/** Every link of the app person `userId` with the name of its hub (none: '', a link this app no longer has). */
export async function hubSignInsOf(
  db: Db,
  userId: string,
): Promise<readonly (HubPerson & { readonly hubName: string })[]> {
  const rows = await tablesOf(db)
    .selectFrom('hub_people')
    .leftJoin('app_links', 'app_links.id', 'hub_people.link_id')
    .select([
      'hub_people.link_id as link_id',
      'hub_people.subject as subject',
      'hub_people.user_id as user_id',
      'hub_people.origin as origin',
      'hub_people.linked_at as linked_at',
      'app_links.hub_name as hub_name',
    ])
    .where('hub_people.user_id', '=', userId)
    .orderBy('hub_people.linked_at', 'asc')
    .orderBy('hub_people.link_id', 'asc')
    .execute();
  return rows.map((row) => ({ ...hubPersonOf(row), hubName: row.hub_name ?? '' }));
}

/**
 * The links of every app person who has one (people with none are absent), oldest first, each with the name of its hub
 * ('' for a link this app no longer has): how many, and (accounts phase 5c) which hubs they come from.
 */
export async function hubLinksOfPeople(
  db: Db,
): Promise<ReadonlyMap<string, readonly { readonly linkId: string; readonly hubName: string }[]>> {
  const rows = await tablesOf(db)
    .selectFrom('hub_people')
    .leftJoin('app_links', 'app_links.id', 'hub_people.link_id')
    .select(['hub_people.user_id as userId', 'hub_people.link_id as linkId', 'app_links.hub_name as hubName'])
    .orderBy('hub_people.linked_at', 'asc')
    .orderBy('hub_people.link_id', 'asc')
    .execute();
  const links = new Map<string, { readonly linkId: string; readonly hubName: string }[]>();
  for (const row of rows) {
    links.set(row.userId, [...(links.get(row.userId) ?? []), { linkId: row.linkId, hubName: row.hubName ?? '' }]);
  }
  return links;
}

/** Forgets every row of `linkId` (the app unlinked from that hub: another pairing may be another hub). */
export async function forgetHubPeople(db: Db, linkId: string): Promise<void> {
  await tablesOf(db).deleteFrom('hub_people').where('link_id', '=', linkId).execute();
}
