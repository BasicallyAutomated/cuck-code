/**
 * What became of each publish (P.9) and each hub import (P.14), kept in the app's database (migration
 * ../migrations/0003_app_link_moves.sql) and never in a process: a relaunch still answers `publishStatus` and a repeated
 * `imports.fromHub`, a publish that was running when the app stopped is found (and reported to the hub as failed), and
 * an import that was being fetched is watched again.
 *
 * Accounts phase 4b: per link. A publish or import id is the hub's own, so every row is kept under the link whose hub
 * asked for it (`link_id`, ../migrations/0010_app_link_many.sql), and every read and change names that link: one hub's
 * ids never reach, report or change another hub's rows. Only the project's newest publish (the Publish dialog) is read
 * across links.
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { AppLinkBuildDelivered } from '../../../../packages/sdk/src/hub/app-link/index.ts';
import type { CoreTables } from '../../../core/db/database.ts';
import { appLinkDb as linkDb } from '../repo.ts';
import { transferSeams } from './seams.ts';

/** The outcomes' handle: the app's database (a verify mutant swaps it for one a relaunch would lose). */
const appLinkDb = (db: Kysely<CoreTables>) => linkDb(transferSeams.outcomeDb(db));

export type PublishPhase = 'building' | 'zipping' | 'sending' | 'delivering' | 'done';

export type PublishState =
  | {
      readonly state: 'building';
      readonly phase: PublishPhase;
      readonly piecesSent: number;
      readonly piecesTotal: number;
    }
  | { readonly state: 'delivered'; readonly delivered: AppLinkBuildDelivered }
  | {
      readonly state: 'failed';
      readonly code: string;
      readonly message: string;
      /** The hub asked which organization (`choose-organization`): the ones the person may publish into. */
      readonly organizations?: readonly PublishOrganization[];
    };

export interface PublishOrganization {
  readonly id: string;
  readonly name: string;
}

export interface PublishRow {
  /** The link whose hub the publish is for. */
  readonly linkId: string;
  readonly publishId: string;
  readonly projectId: string;
  readonly title: string;
  readonly status: PublishState;
  readonly reportedFailure: boolean;
  readonly startedAt: Date;
}

type Row = Awaited<ReturnType<typeof selectOne>>;
const selectOne = (db: Kysely<CoreTables>, linkId: string, publishId: string) =>
  appLinkDb(db)
    .selectFrom('app_link_publishes')
    .selectAll()
    .where('link_id', '=', linkId)
    .where('publish_id', '=', publishId)
    .executeTakeFirst();

function toPublish(row: NonNullable<Row>): PublishRow {
  const status: PublishState =
    row.state === 'delivered'
      ? {
          state: 'delivered',
          delivered: { buildId: row.build_id ?? '', version: row.version ?? 0, url: row.url ?? '' },
        }
      : row.state === 'failed'
        ? {
            state: 'failed',
            code: row.code ?? 'failed',
            message: row.message ?? 'the publish failed',
            ...organizationsField(row.organizations),
          }
        : { state: 'building', phase: row.phase, piecesSent: row.pieces_sent, piecesTotal: row.pieces_total };
  return {
    linkId: row.link_id,
    publishId: row.publish_id,
    projectId: row.project_id,
    title: row.title,
    status,
    reportedFailure: row.reported_failure === 1,
    startedAt: new Date(row.started_at),
  };
}

/** The organizations in a hub answer or a stored row (`[{ id, name }]`); anything else is none, never a guess. */
export function organizationsOf(list: unknown): readonly PublishOrganization[] | undefined {
  if (!Array.isArray(list)) return undefined;
  return list.flatMap((entry: unknown): PublishOrganization[] => {
    if (typeof entry !== 'object' || entry === null) return [];
    const { id, name } = entry as { id?: unknown; name?: unknown };
    return typeof id === 'string' && typeof name === 'string' ? [{ id, name }] : [];
  });
}

function organizationsField(json: string | null): { readonly organizations?: readonly PublishOrganization[] } {
  if (json === null) return {};
  try {
    const organizations = organizationsOf(JSON.parse(json));
    return organizations === undefined ? {} : { organizations };
  } catch {
    return {};
  }
}

/**
 * A publish the hub refused before it opened one (no hub publish id: `refused-<uuid>`), kept as the project's newest
 * publish so the dialog says why and, when the hub asks which organization, offers them. Already "reported": the hub
 * has nothing open to be told about.
 */
export async function recordRefusedPublish(
  db: Kysely<CoreTables>,
  input: {
    readonly linkId: string;
    readonly projectId: string;
    readonly title: string;
    readonly at: Date;
    readonly code: string;
    readonly message: string;
    readonly organizations?: readonly PublishOrganization[];
  },
): Promise<void> {
  await appLinkDb(db)
    .insertInto('app_link_publishes')
    .values({
      link_id: input.linkId,
      publish_id: `refused-${randomUUID()}`,
      project_id: input.projectId,
      title: input.title,
      state: 'failed',
      phase: 'building',
      pieces_sent: 0,
      pieces_total: 0,
      code: input.code,
      message: input.message.slice(0, 2000),
      organizations: input.organizations === undefined ? null : JSON.stringify(input.organizations),
      reported_failure: 1,
      started_at: input.at,
      updated_at: input.at,
    })
    .execute();
}

/** A publish begun (or begun again with the same id: the row that is there stays). */
export async function beginPublish(
  db: Kysely<CoreTables>,
  input: {
    readonly linkId: string;
    readonly publishId: string;
    readonly projectId: string;
    readonly title: string;
    readonly at: Date;
  },
): Promise<PublishRow> {
  await appLinkDb(db)
    .insertInto('app_link_publishes')
    .values({
      link_id: input.linkId,
      publish_id: input.publishId,
      project_id: input.projectId,
      title: input.title,
      state: 'building',
      phase: 'building',
      pieces_sent: 0,
      pieces_total: 0,
      reported_failure: 0,
      started_at: input.at,
      updated_at: input.at,
    })
    .onConflict((conflict) => conflict.columns(['link_id', 'publish_id']).doNothing())
    .execute();
  const row = await selectOne(db, input.linkId, input.publishId);
  if (row === undefined) throw new Error('the publish row was not written');
  return toPublish(row);
}

export async function publishOutcome(
  db: Kysely<CoreTables>,
  linkId: string,
  publishId: string,
): Promise<PublishRow | undefined> {
  const row = await selectOne(db, linkId, publishId);
  return row === undefined ? undefined : toPublish(row);
}

/** The newest publish of a project, whichever hub it is for (the Publish action's progress). */
export async function latestPublishOf(db: Kysely<CoreTables>, projectId: string): Promise<PublishRow | undefined> {
  const row = await appLinkDb(db)
    .selectFrom('app_link_publishes')
    .selectAll()
    .where('project_id', '=', projectId)
    .orderBy('started_at', 'desc')
    .orderBy('publish_id', 'desc')
    .limit(1)
    .executeTakeFirst();
  return row === undefined ? undefined : toPublish(row);
}

/** Progress of a running publish: its phase, and (while sending) the pieces the hub holds. */
export async function setPublishPhase(
  db: Kysely<CoreTables>,
  linkId: string,
  publishId: string,
  at: Date,
  phase: PublishPhase,
  pieces?: { readonly sent: number; readonly total: number },
): Promise<void> {
  await appLinkDb(db)
    .updateTable('app_link_publishes')
    .set({
      phase,
      updated_at: at,
      ...(pieces === undefined ? {} : { pieces_sent: pieces.sent, pieces_total: pieces.total }),
    })
    .where('link_id', '=', linkId)
    .where('publish_id', '=', publishId)
    .where('state', '=', 'building')
    .execute();
}

export async function setPublishDelivered(
  db: Kysely<CoreTables>,
  linkId: string,
  publishId: string,
  at: Date,
  delivered: AppLinkBuildDelivered,
): Promise<void> {
  await appLinkDb(db)
    .updateTable('app_link_publishes')
    .set({
      state: 'delivered',
      phase: 'done',
      build_id: delivered.buildId,
      version: delivered.version,
      url: delivered.url,
      updated_at: at,
    })
    .where('link_id', '=', linkId)
    .where('publish_id', '=', publishId)
    .execute();
}

/**
 * Forgets a publish request (hub API 2.3: a build STAGED at the hub). Its row is for live publishes, whose status the
 * project's publish route reports; a staged build is the hub card's (../hub-tools/cards.ts) until the person presses.
 */
export async function forgetPublish(db: Kysely<CoreTables>, linkId: string, publishId: string): Promise<void> {
  await appLinkDb(db)
    .deleteFrom('app_link_publishes')
    .where('link_id', '=', linkId)
    .where('publish_id', '=', publishId)
    .execute();
}

export async function setPublishFailed(
  db: Kysely<CoreTables>,
  linkId: string,
  publishId: string,
  at: Date,
  failure: { readonly code: string; readonly message: string },
): Promise<void> {
  await appLinkDb(db)
    .updateTable('app_link_publishes')
    .set({ state: 'failed', code: failure.code, message: failure.message.slice(0, 2000), updated_at: at })
    .where('link_id', '=', linkId)
    .where('publish_id', '=', publishId)
    .execute();
}

export async function markFailureReported(db: Kysely<CoreTables>, linkId: string, publishId: string): Promise<void> {
  await appLinkDb(db)
    .updateTable('app_link_publishes')
    .set({ reported_failure: 1 })
    .where('link_id', '=', linkId)
    .where('publish_id', '=', publishId)
    .execute();
}

/** Publishes a stopped process left `building` (the caller marks them failed and tells the hub). */
export async function interruptedPublishes(db: Kysely<CoreTables>): Promise<readonly PublishRow[]> {
  const rows = await appLinkDb(db)
    .selectFrom('app_link_publishes')
    .selectAll()
    .where('state', '=', 'building')
    .execute();
  return rows.map(toPublish);
}

/** Failed publishes whose failure the hub has not heard yet (a hub that was away is told on the next launch). */
export async function unreportedFailures(db: Kysely<CoreTables>): Promise<readonly PublishRow[]> {
  const rows = await appLinkDb(db)
    .selectFrom('app_link_publishes')
    .selectAll()
    .where('state', '=', 'failed')
    .where('reported_failure', '=', 0)
    .execute();
  return rows.map(toPublish);
}

// ── hub imports ──

export type HubImportState =
  | { readonly state: 'fetching'; readonly localImportId: string }
  | { readonly state: 'imported'; readonly localImportId: string; readonly projectId: string | null }
  | { readonly state: 'failed'; readonly localImportId: string; readonly reason: string };

export interface HubImportRow {
  /** The link whose hub staged the import. */
  readonly linkId: string;
  readonly importId: string;
  readonly name: string;
  readonly status: HubImportState;
  readonly reported: boolean;
}

function toImport(row: {
  link_id: string;
  import_id: string;
  local_import_id: string;
  name: string;
  state: 'fetching' | 'imported' | 'failed';
  project_id: string | null;
  reason: string | null;
  reported: number;
}): HubImportRow {
  const local = row.local_import_id;
  const status: HubImportState =
    row.state === 'imported'
      ? { state: 'imported', localImportId: local, projectId: row.project_id }
      : row.state === 'failed'
        ? { state: 'failed', localImportId: local, reason: row.reason ?? 'the import failed' }
        : { state: 'fetching', localImportId: local };
  return { linkId: row.link_id, importId: row.import_id, name: row.name, status, reported: row.reported === 1 };
}

export async function hubImportOutcome(
  db: Kysely<CoreTables>,
  linkId: string,
  importId: string,
): Promise<HubImportRow | undefined> {
  const row = await appLinkDb(db)
    .selectFrom('app_link_hub_imports')
    .selectAll()
    .where('link_id', '=', linkId)
    .where('import_id', '=', importId)
    .executeTakeFirst();
  return row === undefined ? undefined : toImport(row);
}

export async function beginHubImport(
  db: Kysely<CoreTables>,
  input: {
    readonly linkId: string;
    readonly importId: string;
    readonly localImportId: string;
    readonly name: string;
    readonly at: Date;
  },
): Promise<void> {
  await appLinkDb(db)
    .insertInto('app_link_hub_imports')
    .values({
      link_id: input.linkId,
      import_id: input.importId,
      local_import_id: input.localImportId,
      name: input.name,
      state: 'fetching',
      reported: 0,
      started_at: input.at,
      updated_at: input.at,
    })
    .execute();
}

export async function endHubImport(
  db: Kysely<CoreTables>,
  linkId: string,
  importId: string,
  at: Date,
  outcome: Exclude<HubImportState, { state: 'fetching' }>,
): Promise<void> {
  await appLinkDb(db)
    .updateTable('app_link_hub_imports')
    .set({
      state: outcome.state,
      project_id: outcome.state === 'imported' ? outcome.projectId : null,
      reason: outcome.state === 'failed' ? outcome.reason.slice(0, 2000) : null,
      updated_at: at,
    })
    .where('link_id', '=', linkId)
    .where('import_id', '=', importId)
    .execute();
}

export async function markImportReported(db: Kysely<CoreTables>, linkId: string, importId: string): Promise<void> {
  await appLinkDb(db)
    .updateTable('app_link_hub_imports')
    .set({ reported: 1 })
    .where('link_id', '=', linkId)
    .where('import_id', '=', importId)
    .execute();
}

/** Imports to pick up again after a relaunch: still fetching, or ended with the hub not yet told. */
export async function openHubImports(db: Kysely<CoreTables>): Promise<readonly HubImportRow[]> {
  const rows = await appLinkDb(db)
    .selectFrom('app_link_hub_imports')
    .selectAll()
    .where((eb) => eb.or([eb('state', '=', 'fetching'), eb('reported', '=', 0)]))
    .execute();
  return rows.map(toImport);
}
