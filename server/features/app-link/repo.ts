/**
 * The app link's tables (./migrations/0001_app_link.sql) and the handle its code queries them through. Accounts phase
 * 4b (./migrations/0010_app_link_many.sql): one row per paired hub. The first keeps the id 'link' (`LINK_ROW_ID`),
 * every other gets a fresh one; code acting for a hub names its link, and code acting for "the link" of before (an old
 * client's routes, a call with no hub of its own) takes the PRIMARY one: 'link' while it is paired, else the oldest.
 */
import { randomUUID } from 'node:crypto';
import type { Generated, Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { clearLinkOutbox, type LinkOutboxTables } from '../../core/link/outbox.ts';
import type { CodeProjectTables } from '../code/projects-repo.ts';
import { recountMembers } from '../organizations/service.ts';
import { releaseHubDirectory } from './hub-businesses.ts';
import { forgetHubPeople } from './hub-people.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type AppLinkTables = {
  app_links: {
    /** 'link' for the first hub paired (and every link made before accounts phase 4b); a fresh id for each other. */
    id: string;
    install_id: string;
    hub_url: string;
    hub_name: string;
    owner_name: string;
    /** The app user who made the link (credentials from the hub are theirs alone); null before migration 0006. */
    linked_by_user_id: string | null;
    hub_version: string;
    hub_api_version: string;
    capabilities: readonly string[];
    heartbeat_ms: number;
    public_key: string;
    private_key_sealed: string;
    up_seq: Generated<number>;
    paired_at: Date;
    last_contact_at: Date | null;
  };
  app_link_hidden_projects: {
    project_id: string;
    hidden_at: Generated<Date>;
  };
  /** P.9: what became of each build publish (./transfers/outcomes.ts). */
  app_link_publishes: {
    /** The hub the publish is for (0010): a publish id is that hub's. */
    link_id: string;
    publish_id: string;
    project_id: string;
    title: string;
    state: 'building' | 'delivered' | 'failed';
    phase: 'building' | 'zipping' | 'sending' | 'delivering' | 'done';
    pieces_sent: number;
    pieces_total: number;
    build_id: string | null;
    version: number | null;
    url: string | null;
    code: string | null;
    message: string | null;
    /** A request the hub refused (0008): the organizations it offered to choose from, as JSON `[{ id, name }]`. */
    organizations: string | null;
    reported_failure: number;
    started_at: Date;
    updated_at: Date;
  };
  /** 2.8: the person's settings per link (./hosted-ui.ts; 0010); no row reads as the defaults. */
  app_link_settings: {
    link_id: string;
    /** "Open this app inside AutoHUB" (1: on, the default). */
    hosted_ui: number;
    /** Accounts phase 5b: what the link's hub last said of Stockyard auto-assign (0011; 0: off, the default). */
    stockyard_auto_assign: Generated<number>;
  };
  /** P.14: what became of each import the hub staged for this app (./transfers/outcomes.ts). */
  app_link_hub_imports: {
    /** The hub that staged the import (0010): an import id is that hub's. */
    link_id: string;
    import_id: string;
    local_import_id: string;
    name: string;
    state: 'fetching' | 'imported' | 'failed';
    project_id: string | null;
    reason: string | null;
    reported: number;
    started_at: Date;
    updated_at: Date;
  };
};

export type AppLinkDb = Kysely<CoreTables & AppLinkTables & LinkOutboxTables & CodeProjectTables>;
export const appLinkDb = (db: Kysely<CoreTables>): AppLinkDb =>
  db.$extendTables<AppLinkTables & LinkOutboxTables & CodeProjectTables>();

export const LINK_ROW_ID = 'link' as const;

export type StoredLink = Awaited<ReturnType<typeof listLinks>>[number];

/** Every link, the primary first (`LINK_ROW_ID`, then by pairing time). */
export async function listLinks(db: Kysely<CoreTables>) {
  const rows = await appLinkDb(db).selectFrom('app_links').selectAll().orderBy('paired_at').orderBy('id').execute();
  return [...rows.filter((row) => row.id === LINK_ROW_ID), ...rows.filter((row) => row.id !== LINK_ROW_ID)];
}

/**
 * The link `linkId`; with no id, the primary link (what "the link" meant before 4b). Undefined when there is none.
 * Code that acts for a hub (a frame, a page tunnel, a row of that hub's) always names it.
 */
export async function loadLink(db: Kysely<CoreTables>, linkId?: string): Promise<StoredLink | undefined> {
  if (linkId !== undefined) {
    return appLinkDb(db).selectFrom('app_links').selectAll().where('id', '=', linkId).executeTakeFirst();
  }
  return (await listLinks(db))[0];
}

/**
 * Whether `linkId` is the primary link (the first hub's; with none stored, the first link's id is): what only one hub
 * may do here (hub-linked workers, and for now publishes, imports and hub cards) is its.
 */
export async function isPrimaryLink(db: Kysely<CoreTables>, linkId: string): Promise<boolean> {
  return ((await loadLink(db))?.id ?? LINK_ROW_ID) === linkId;
}

/** The id a new pairing gets: 'link' while no link holds it (the first hub, as before 4b), else a fresh one. */
export async function newLinkId(db: Kysely<CoreTables>): Promise<string> {
  return (await loadLink(db, LINK_ROW_ID)) === undefined ? LINK_ROW_ID : randomUUID();
}

/**
 * Forgets the link `linkId` and only it: its row (and so the sealed device key), every row waiting for its hub, which
 * app person each of its hub people is (accounts phase 4a: a later pairing may be another hub, whose ids mean other
 * people), and the settings of a link that is not the first (the first's stay for the next first pairing, as before).
 * Its publishes and hub imports stay (the person's history) but are marked told: none is ever reported to a hub again
 * (a later pairing may get the id 'link' back, and must never hear this hub's publish or import ids).
 * Accounts phase 5c: the memberships its hub's directory gave end, and its businesses' rows go (./hub-businesses.ts ›
 * releaseHubDirectory); their organisations, projects and accounts stay. Answers the people whose memberships ended
 * (the caller has their access checked again).
 * No other link's row, person or setting is touched; no account ever is.
 */
export async function wipeLink(db: Kysely<CoreTables>, linkId: string = LINK_ROW_ID): Promise<readonly string[]> {
  const link = await loadLink(db, linkId);
  if (link === undefined) return [];
  return db.transaction().execute(async (trx) => {
    await clearLinkOutbox(trx, link.install_id);
    const released = await releaseHubDirectory(trx, link.id);
    for (const orgId of released.orgIds) await recountMembers(trx, orgId);
    await forgetHubPeople(trx, link.id);
    if (link.id !== LINK_ROW_ID) {
      await appLinkDb(trx).deleteFrom('app_link_settings').where('link_id', '=', link.id).execute();
    }
    await appLinkDb(trx)
      .updateTable('app_link_publishes')
      .set({ reported_failure: 1 })
      .where('link_id', '=', link.id)
      .execute();
    await appLinkDb(trx)
      .updateTable('app_link_hub_imports')
      .set({ reported: 1 })
      .where('link_id', '=', link.id)
      .execute();
    await appLinkDb(trx).deleteFrom('app_links').where('id', '=', link.id).execute();
    return released.userIds;
  });
}

/** 2.8: whether "Open this app inside AutoHUB" is on for the link `linkId` (on when never set). */
export async function loadHostedUiSetting(db: Kysely<CoreTables>, linkId: string = LINK_ROW_ID): Promise<boolean> {
  const row = await appLinkDb(db)
    .selectFrom('app_link_settings')
    .select('hosted_ui')
    .where('link_id', '=', linkId)
    .executeTakeFirst();
  return row === undefined ? true : row.hosted_ui === 1;
}

/** 2.8: stores "Open this app inside AutoHUB" for the link `linkId`. */
export async function storeHostedUiSetting(
  db: Kysely<CoreTables>,
  enabled: boolean,
  linkId: string = LINK_ROW_ID,
): Promise<void> {
  const value = enabled ? 1 : 0;
  await appLinkDb(db)
    .insertInto('app_link_settings')
    .values({ link_id: linkId, hosted_ui: value })
    .onConflict((oc) => oc.column('link_id').doUpdateSet({ hosted_ui: value }))
    .execute();
}
