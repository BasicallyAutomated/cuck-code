/**
 * Spend for the linked hub (ledger P.8): every PRICED ledger row (outcome ok, a known cost) becomes one `spend` row in
 * the app link's outbox, in the ledger write's own transaction, so a rolled-back write leaves none and a committed
 * one is delivered exactly once (the outbox's drain). The dedupe key is the LEDGER ROW's (`ledger:<id>`), never an
 * attempt's. An app that is not linked keeps nothing.
 */
import type { Kysely } from 'kysely';
import {
  HUB_SPEND_SCHEMA,
  HUB_SPEND_VERSION,
  type HubSpendCostBasis,
  type HubSpendPayload,
} from '../../../packages/sdk/src/hub/spend.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { enqueueActivityRow } from '../activity-recording/outbox.ts';
import { linkedJobIfAny } from '../app-link/ops/store.ts';

/** What a spend row is made from: one ledger row, as written. */
export interface LedgerSpend {
  readonly ledgerRowId: string;
  readonly orgId: string;
  readonly userId: string;
  readonly outcome: 'ok' | 'failed' | 'parked';
  readonly vendor: string | null;
  readonly modelId: string | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number | null;
  readonly basis: HubSpendCostBasis;
  readonly billed?: boolean;
  readonly feature: string | null;
  readonly projectId: string | null;
  readonly sessionId: string | null;
  readonly taskId: string | null;
  readonly at: Date;
}

/** The vendor a catalogue model id names (`anthropic/claude-sonnet-5-5` → `anthropic`); null without one. */
export function vendorOf(modelId: string | null): string | null {
  if (modelId === null) return null;
  const slash = modelId.indexOf('/');
  return slash > 0 ? modelId.slice(0, slash) : null;
}

/** A row the hub is told about: a call that answered with a known price. */
export const isPricedSpend = (row: LedgerSpend): boolean => row.outcome === 'ok' && row.costUsd !== null;

export function spendPayload(row: LedgerSpend & { readonly costUsd: number }, subject: string | null): HubSpendPayload {
  return {
    schema: HUB_SPEND_SCHEMA,
    version: HUB_SPEND_VERSION,
    ledgerRowId: row.ledgerRowId,
    vendor: row.vendor,
    model: row.modelId,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    cost: { usd: row.costUsd, basis: row.basis, ...(row.billed === undefined ? {} : { billed: row.billed }) },
    feature: row.feature,
    projectId: row.projectId,
    sessionId: row.sessionId,
    taskId: row.taskId,
    subject,
    attribution: subject === null ? 'unattributed' : 'hub',
  };
}

/** The Launch Site job and hub business a project is linked to (P.5). */
export interface ProjectHubLink {
  readonly launchSiteJobId: string;
  readonly hubBusinessId: string;
  /** The link whose hub the job is (accounts phase 4b): the spend row goes to that hub. */
  readonly linkId: string;
}

/**
 * The project's linked Launch Site job and its business, when it has one (`projects.linkJob` or the app's own picker,
 * P.5, kept in `app_link_project_jobs`); null: the spend row goes to the person's own ledger at the hub.
 */
export async function projectHubLink(db: Kysely<CoreTables>, projectId: string | null): Promise<ProjectHubLink | null> {
  if (projectId === null) return null;
  const job = await linkedJobIfAny(db, projectId);
  return job === null
    ? null
    : { launchSiteJobId: job.launchSiteJobId, hubBusinessId: job.businessId, linkId: job.linkId };
}

/**
 * The local app's spend row (P.8 over the app link): the hub files it for the install's owner, under the linked
 * job's business when the project has one (`hubBusinessId`, `launchSiteJobId`), else on the person's own ledger
 * (`hubBusinessId: null`). The app never names a hub person: `subject` is null and the hub uses the install's owner.
 */
export function localSpendPayload(
  row: LedgerSpend & { readonly costUsd: number },
  link: ProjectHubLink | null,
): HubSpendPayload & { readonly hubBusinessId: string | null } {
  const base = spendPayload(row, null);
  return link === null
    ? { ...base, hubBusinessId: null }
    : { ...base, launchSiteJobId: link.launchSiteJobId, hubBusinessId: link.hubBusinessId };
}

/**
 * Keeps the spend row of a priced ledger row for the LINKED hub, in the ledger write's own
 * transaction, once per ledger row (`ledger:<id>`); an app that is not linked keeps nothing.
 */
export async function enqueueLocalSpend(trx: Kysely<CoreTables>, row: LedgerSpend): Promise<boolean> {
  if (row.costUsd === null || !isPricedSpend(row)) return false;
  const link = await projectHubLink(trx, row.projectId);
  const payload = localSpendPayload({ ...row, costUsd: row.costUsd }, link);
  return enqueueActivityRow(trx, {
    kind: 'spend',
    occurredAt: row.at,
    payload,
    eventId: row.ledgerRowId,
    ...(link === null ? {} : { linkId: link.linkId }),
  });
}

/**
 * Keeps the spend row for `row` for the linked hub (`enqueueLocalSpend`); true when a row was added. Call it with the
 * transaction that wrote the ledger row (`inLedgerTransaction`).
 */
export function enqueueLedgerSpend(trx: Kysely<CoreTables>, row: LedgerSpend): Promise<boolean> {
  return enqueueLocalSpend(trx, row);
}

/**
 * Runs `fn` in `db`'s transaction, or in a new one when `db` is not one: the ledger row and its spend row together,
 * (the one connection is held for the two statements only).
 */
export async function inLedgerTransaction<R>(
  db: Kysely<CoreTables>,
  fn: (trx: Kysely<CoreTables>) => Promise<R>,
): Promise<R> {
  if (db.isTransaction) return fn(db);
  return db.transaction().execute(fn);
}
