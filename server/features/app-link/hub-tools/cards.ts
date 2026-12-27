/**
 * The hub cards this app holds (hub API 2.3; ../migrations/0005_app_link_hub_cards.sql): one row per card, the part as
 * it stands now. A press is only ever relayed for a card held here (an id the app never showed is `not found`), and the
 * row moves with each outcome: the app's own press, a hub door's decision coming down, a status read.
 *
 * The part's builders live here too: everything a card shows is copied from the hub's answer when it is made (the
 * hub's words are data, bounded by the part's schema).
 *
 * Accounts phase 4b: each card is its hub's (`link_id`): kept under the link whose hub holds the proposal or the staged
 * publish, and only that link's hub is asked about it, presses it or moves it. A card id is unique here, so an id one
 * hub names that another hub's card already holds is never saved over it (`saveCard` answers false).
 */
import type { ColumnType, Kysely } from 'kysely';
import type {
  AppLinkHubApproval,
  AppLinkHubApprovalState,
  AppLinkStagedBuild,
  AppLinkStagedBuildState,
} from '../../../../packages/sdk/src/hub/app-link/index.ts';
import type { HubApprovalPart, HubCard, HubPublishPart } from '../../../../src/api/contract/index.ts';
import { hubCardSchema } from '../../../../src/api/worker/http/hub-cards.ts';
import type { CoreTables } from '../../../core/db/database.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type HubCardTables = {
  app_link_hub_cards: {
    id: string;
    /** The hub that holds the proposal or the staged publish (0010): a press asks it, and only it. */
    link_id: string;
    kind: 'approval' | 'publish';
    session_id: string;
    ref_id: string;
    part_json: ColumnType<unknown, string, string>;
    status: string;
    created_at: Date;
    updated_at: Date;
  };
  app_link_hub_notes: {
    id: string;
    session_id: string;
    card_id: string;
    body: string;
    created_at: Date;
    delivered_at: Date | null;
  };
};

export const hubCardsDb = (db: Kysely<CoreTables>) => db.$extendTables<HubCardTables>();

/** The statuses a card can still change from (the ones a status read refreshes). */
export const OPEN_STATUSES: readonly string[] = ['waiting', 'deciding', 'staged', 'publishing'];

export const approvalCardId = (approvalId: string) => `hub-approval-${approvalId}`;
export const publishCardId = (publishId: string) => `hub-publish-${publishId}`;

const RESULT_TEXT = 2000;

export function approvalCard(sessionId: string, hubName: string, approval: AppLinkHubApproval): HubApprovalPart {
  return {
    type: 'hub_approval',
    id: approvalCardId(approval.approvalId),
    sessionId,
    approvalId: approval.approvalId,
    hubName: hubName.slice(0, 200),
    organization: { id: approval.organization.id, name: approval.organization.name.slice(0, 200) },
    tool: approval.tool.slice(0, 100),
    area: approval.area.slice(0, 80),
    title: approval.title.slice(0, 300),
    previewText: approval.previewText.slice(0, 4000),
    previewHash: approval.previewHash,
    approveUrl: approval.approveUrl.slice(0, 600),
    status: 'waiting',
    ok: null,
    resultText: null,
    decidedVia: null,
    createdAt: new Date(approval.createdAt).toISOString(),
    expiresAt: new Date(approval.expiresAt).toISOString(),
    decidedAt: null,
  };
}

/** The card as an approval's state says it stands now (a waiting state leaves a `deciding` card as it was). */
export function withApprovalState(card: HubApprovalPart, state: AppLinkHubApprovalState): HubApprovalPart {
  if (state.outcome === 'waiting') return card;
  return {
    ...card,
    status: state.outcome,
    ok: state.ok,
    resultText: state.result === null ? null : state.result.slice(0, RESULT_TEXT),
    decidedVia: state.decidedVia,
    decidedAt: state.decidedAt === null ? null : new Date(state.decidedAt).toISOString(),
  };
}

export function publishCard(
  sessionId: string,
  projectId: string,
  hubName: string,
  staged: AppLinkStagedBuild,
): HubPublishPart {
  return {
    type: 'hub_publish',
    id: publishCardId(staged.publishId),
    sessionId,
    publishId: staged.publishId,
    projectId,
    hubName: hubName.slice(0, 200),
    organization: { id: staged.organization.id, name: staged.organization.name.slice(0, 200) },
    title: staged.title.slice(0, 120),
    files: staged.files,
    unpackedBytes: staged.unpackedBytes,
    zipBytes: staged.zipBytes,
    zipSha256: staged.zipSha256,
    replaces: staged.replaces,
    status: 'staged',
    url: null,
    version: null,
    reason: null,
    decidedVia: null,
    createdAt: new Date(staged.stagedAt).toISOString(),
    expiresAt: new Date(staged.expiresAt).toISOString(),
    decidedAt: null,
  };
}

export function withStagedState(card: HubPublishPart, state: AppLinkStagedBuildState, at: Date): HubPublishPart {
  const ended = state.state !== 'staged' && state.state !== 'publishing';
  return {
    ...card,
    status: state.state,
    url: state.build?.url ?? card.url,
    version: state.build?.version ?? card.version,
    reason: state.reason ?? (state.state === 'staged' ? card.reason : null),
    decidedVia: state.decidedVia ?? card.decidedVia,
    decidedAt: ended ? (card.decidedAt ?? at.toISOString()) : card.decidedAt,
  };
}

function read(row: { part_json: unknown }): HubCard | null {
  const parsed = hubCardSchema.safeParse(row.part_json);
  return parsed.success ? parsed.data : null;
}

/**
 * Keeps a card of the link `linkId` (made, or moved by an outcome): one row per card id. False when the id is held by
 * another link's card, which is left as it was.
 */
export async function saveCard(db: Kysely<CoreTables>, card: HubCard, at: Date, linkId: string): Promise<boolean> {
  const kind = card.type === 'hub_approval' ? 'approval' : 'publish';
  const refId = card.type === 'hub_approval' ? card.approvalId : card.publishId;
  const json = JSON.stringify(card);
  const written = await hubCardsDb(db)
    .insertInto('app_link_hub_cards')
    .values({
      id: card.id,
      link_id: linkId,
      kind,
      session_id: card.sessionId,
      ref_id: refId,
      part_json: json,
      status: card.status,
      created_at: at,
      updated_at: at,
    })
    .onConflict((conflict) =>
      conflict
        .column('id')
        .doUpdateSet({ part_json: json, status: card.status, updated_at: at })
        .where('app_link_hub_cards.link_id', '=', linkId),
    )
    .executeTakeFirst();
  return Number(written.numInsertedOrUpdatedRows ?? 0) === 1;
}

/** The link whose hub holds the card `id`; undefined: no such card. */
export async function cardLinkOf(db: Kysely<CoreTables>, id: string): Promise<string | undefined> {
  return (
    await hubCardsDb(db).selectFrom('app_link_hub_cards').select('link_id').where('id', '=', id).executeTakeFirst()
  )?.link_id;
}

/** A card held here and the link whose hub holds it (its reads and presses go to that hub only); null: none. */
export async function heldCard(
  db: Kysely<CoreTables>,
  id: string,
): Promise<{ readonly card: HubCard; readonly linkId: string } | null> {
  const row = await hubCardsDb(db)
    .selectFrom('app_link_hub_cards')
    .select(['part_json', 'link_id'])
    .where('id', '=', id)
    .executeTakeFirst();
  const card = row === undefined ? null : read(row);
  return row === undefined || card === null ? null : { card, linkId: row.link_id };
}

export async function cardById(db: Kysely<CoreTables>, id: string): Promise<HubCard | null> {
  const row = await hubCardsDb(db)
    .selectFrom('app_link_hub_cards')
    .select('part_json')
    .where('id', '=', id)
    .executeTakeFirst();
  return row === undefined ? null : read(row);
}

/**
 * Moves a card from `from` to `next` only while it is still in `from` (the claim: two presses of one card relay one).
 * True when it moved.
 */
export async function moveCard(db: Kysely<CoreTables>, from: string, next: HubCard, at: Date): Promise<boolean> {
  const result = await hubCardsDb(db)
    .updateTable('app_link_hub_cards')
    .set({ part_json: JSON.stringify(next), status: next.status, updated_at: at })
    .where('id', '=', next.id)
    .where('status', '=', from)
    .executeTakeFirst();
  return Number(result.numUpdatedRows) === 1;
}

/** The link's cards that can still change (refreshed when its stream opens). */
export async function openCards(db: Kysely<CoreTables>, linkId: string): Promise<readonly HubCard[]> {
  const rows = await hubCardsDb(db)
    .selectFrom('app_link_hub_cards')
    .select('part_json')
    .where('link_id', '=', linkId)
    .where('status', 'in', [...OPEN_STATUSES])
    .orderBy('created_at')
    .limit(200)
    .execute();
  return rows.map(read).filter((card): card is HubCard => card !== null);
}
