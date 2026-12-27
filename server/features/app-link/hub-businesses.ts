/**
 * The directory's tables (accounts phase 5c, ./migrations/0012_hub_directory.sql): which organisation each business
 * of a hub is (`hub_businesses`), and which memberships a hub gave (`hub_memberships`; any other is manual). A leaf (it
 * imports no feature): the link's own repo (./repo.ts › wipeLink) releases a link's here, and the organisations and
 * machines lists read the hubs' names from it. What a directory frame does with them is ./hub-directory.ts.
 */
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden } from '../../core/errors.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type HubDirectoryTables = {
  hub_businesses: { link_id: string; business_id: string; org_id: string; name: string };
  hub_memberships: { link_id: string; business_id: string; org_id: string; user_id: string };
  hub_business_history: { hub_url: string; business_id: string; org_id: string };
  org_members: { org_id: string; user_id: string; role_id: string; created_at: Date };
  orgs: { id: string; name: string; personal: boolean; member_count: number; created_at: Date };
  app_links: { id: string; hub_name: string };
};

type Db = Kysely<CoreTables>;
export const directoryDb = (db: Db) => db.$extendTables<HubDirectoryTables>();

/** Where a business's organisation comes from: the link and the hub's name (shown with it). */
export interface HubOrigin {
  readonly linkId: string;
  readonly hubName: string;
}

/**
 * Takes back the memberships the link `linkId` gave (one business's, one person's, or all), in the caller's
 * transaction: each one's `org_members` row (never an owner's: a person made owner here keeps it) and its own row.
 * Answers the people and organisations touched (their access is checked again; the counts are made again).
 */
export async function releaseHubMemberships(
  db: Db,
  scope: { readonly linkId: string; readonly businessId?: string; readonly userId?: string },
): Promise<{ readonly userIds: readonly string[]; readonly orgIds: readonly string[] }> {
  const tables = directoryDb(db);
  let query = tables.selectFrom('hub_memberships').select(['org_id', 'user_id']).where('link_id', '=', scope.linkId);
  if (scope.businessId !== undefined) query = query.where('business_id', '=', scope.businessId);
  if (scope.userId !== undefined) query = query.where('user_id', '=', scope.userId);
  const rows = await query.execute();
  for (const row of rows) {
    await tables
      .deleteFrom('hub_memberships')
      .where('org_id', '=', row.org_id)
      .where('user_id', '=', row.user_id)
      .execute();
    await tables
      .deleteFrom('org_members')
      .where('org_id', '=', row.org_id)
      .where('user_id', '=', row.user_id)
      .where('role_id', '!=', 'owner')
      .execute();
  }
  return { userIds: [...new Set(rows.map((row) => row.user_id))], orgIds: [...new Set(rows.map((row) => row.org_id))] };
}

/**
 * The link `linkId` is unpaired (./repo.ts › wipeLink, in its transaction): every membership it gave ends, then its
 * businesses' rows go. Their organisations, their projects and every account stay (ordinary ones from now on; their
 * admins add people by hand). Answers the people whose memberships ended and their organisations (counted again by
 * the caller).
 */
export async function releaseHubDirectory(
  db: Db,
  linkId: string,
): Promise<{ readonly userIds: readonly string[]; readonly orgIds: readonly string[] }> {
  const released = await releaseHubMemberships(db, { linkId });
  await directoryDb(db).deleteFrom('hub_businesses').where('link_id', '=', linkId).execute();
  return released;
}

/**
 * The organisation the business `businessId` of the hub at `hubUrl` was made as, when no link holds it now (it left the
 * directory, or its hub was unpaired): it comes back as the same one. Never another address's (another deployment).
 */
export async function detachedOrgOf(db: Db, hubUrl: string, businessId: string): Promise<string | undefined> {
  const row = await directoryDb(db)
    .selectFrom('hub_business_history')
    .select('org_id')
    .where('hub_url', '=', hubUrl)
    .where('business_id', '=', businessId)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('hub_businesses')
            .select('org_id')
            .whereRef('hub_businesses.org_id', '=', 'hub_business_history.org_id'),
        ),
      ),
    )
    .executeTakeFirst();
  return row?.org_id;
}

/** Keeps which organisation the business `businessId` of the hub at `hubUrl` is made as (./migrations/0013). */
export async function rememberBusinessOrg(db: Db, hubUrl: string, businessId: string, orgId: string): Promise<void> {
  await directoryDb(db)
    .insertInto('hub_business_history')
    .values({ hub_url: hubUrl, business_id: businessId, org_id: orgId })
    .onConflict((oc) => oc.columns(['hub_url', 'business_id']).doUpdateSet({ org_id: orgId }))
    .execute();
}

/** The hub each of `orgIds` is a business of (absent: an organisation of this app's own). */
export async function hubOriginsOf(db: Db, orgIds: readonly string[]): Promise<ReadonlyMap<string, HubOrigin>> {
  if (orgIds.length === 0) return new Map();
  const rows = await directoryDb(db)
    .selectFrom('hub_businesses')
    .leftJoin('app_links', 'app_links.id', 'hub_businesses.link_id')
    .select(['hub_businesses.org_id as orgId', 'hub_businesses.link_id as linkId', 'app_links.hub_name as hubName'])
    .where('hub_businesses.org_id', 'in', orgIds)
    .execute();
  return new Map(rows.map((row) => [row.orgId, { linkId: row.linkId, hubName: row.hubName ?? '' }]));
}

/** What the link `linkId`'s hub calls itself and its business `businessId` (null: unknown, or not in its directory). */
export async function hubNamesOf(
  db: Db,
  linkId: string,
  businessId: string | null,
): Promise<{ readonly hubName: string | null; readonly businessName: string | null }> {
  const tables = directoryDb(db);
  const link = await tables.selectFrom('app_links').select('hub_name').where('id', '=', linkId).executeTakeFirst();
  const business =
    businessId === null
      ? undefined
      : await tables
          .selectFrom('hub_businesses')
          .select('name')
          .where('link_id', '=', linkId)
          .where('business_id', '=', businessId)
          .executeTakeFirst();
  return { hubName: link?.hub_name ?? null, businessName: business?.name ?? null };
}

/**
 * Refuses (403, with the reason) renaming or deleting an organisation while it is a hub's business: the hub names it
 * and says when it is gone. Its members are still added by hand. Once its hub is unpaired, or the business leaves the
 * directory, it is an ordinary organisation again.
 */
export async function refuseHubBusinessChange(db: Db, orgId: string, change: 'rename' | 'delete'): Promise<void> {
  const origin = (await hubOriginsOf(db, [orgId])).get(orgId);
  if (origin === undefined) return;
  const where = origin.hubName === '' ? 'its AutoHUB' : `AutoHUB (${origin.hubName})`;
  throw forbidden(
    `This organisation is a business of ${where}: it is ${change === 'rename' ? 'renamed' : 'deleted'} there, not here.`,
  );
}
