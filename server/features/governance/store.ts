/**
 * THE writer and reader of the governance tables (A4b.1, A4b.2, A4b.4):
 *
 *   loadBlocks(db, scope)          the blocks that apply to a piece of work: its organisation's and its project's
 *   saveBlocks(db, …)              replaces an organisation's or a project's own list (the caller checked who)
 *   loadPolicy(db, orgId)          the organisation's AI policy (the open one when it never saved one)
 *   savePolicy(db, …)              writes it
 *   monthSpend(db, orgId, now)     model spend this calendar month (UTC), what the ceiling compares
 *   recordTrail(db, entry)         one trail row; NEVER throws (a trail that cannot be written must not fail the
 *                                  work it describes: the server log carries the error)
 *
 * The handle decides who: a person's transaction reads what row-level security lets them see and writes their own
 * rows; the system handle (a runner's frame, which names no person) is used only where the caller says so.
 */
import { sql, type Kysely } from 'kysely';
import type {
  AiPolicy,
  AiVendorId,
  DataTrailDestinationKind,
  DataTrailOutcome,
  DataTrailSurface,
  GovernanceBlock,
  GovernanceBlockInput,
  GovernanceBlockScope,
} from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { isUuid } from '../../core/ids.ts';
import { governanceDb } from './repo.ts';
import { OPEN_POLICY, type AppliedBlock } from './rules.ts';
import { transaction } from '../../core/db/tenancy.ts';

/** Where a piece of work belongs: its organisation and its project (either may be absent). */
export interface WorkScope {
  readonly orgId: string | null;
  readonly projectId: string | null;
}

export async function loadBlocks(db: Kysely<CoreTables>, scope: WorkScope): Promise<readonly AppliedBlock[]> {
  const orgId = scope.orgId !== null && isUuid(scope.orgId) ? scope.orgId : null;
  const projectId = scope.projectId !== null && isUuid(scope.projectId) ? scope.projectId : null;
  if (orgId === null && projectId === null) return [];
  const rows = await governanceDb(db)
    .selectFrom('governance_blocks')
    .select(['kind', 'value', 'scope'])
    .where((eb) =>
      eb.or([
        ...(orgId === null ? [] : [eb.and([eb('scope', '=', 'org'), eb('org_id', '=', orgId)])]),
        ...(projectId === null ? [] : [eb.and([eb('scope', '=', 'project'), eb('project_id', '=', projectId)])]),
      ]),
    )
    .execute();
  return rows;
}

/** The blocks of one scope with who set them, oldest first (the screens' lists). */
export async function listBlocks(
  db: Kysely<CoreTables>,
  scope: GovernanceBlockScope,
  ownerId: string,
): Promise<readonly GovernanceBlock[]> {
  const rows = await governanceDb(db)
    .selectFrom('governance_blocks as b')
    .leftJoin('users as u', 'u.id', 'b.created_by')
    .select(['b.id', 'b.kind', 'b.value', 'b.scope', 'b.created_at', 'u.display_name'])
    .where('b.scope', '=', scope)
    .where(scope === 'org' ? 'b.org_id' : 'b.project_id', '=', ownerId)
    .orderBy('b.created_at')
    .orderBy('b.id')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    value: row.value,
    scope: row.scope,
    setAt: row.created_at.toISOString(),
    setBy: row.display_name ?? null,
  }));
}

/**
 * Replaces the list of one scope: a block kept (same kind and value) keeps its date and author; the rest are added
 * now, by `userId`. On the system handle, after the caller's own right check.
 */
export async function saveBlocks(
  db: Kysely<CoreTables>,
  scope: GovernanceBlockScope,
  ownerId: string,
  blocks: readonly GovernanceBlockInput[],
  userId: string,
  now: Date,
): Promise<void> {
  const gdb = governanceDb(db);
  const ownerColumn = scope === 'org' ? 'org_id' : 'project_id';
  const key = (block: GovernanceBlockInput) => `${block.kind}\u0000${block.value}`;
  const wanted = new Map(blocks.map((block) => [key(block), block]));
  // The caller's transaction when it is one, else a short one (../../core/db/tenancy.ts).
  await transaction(gdb, async (trx) => {
    const existing = await trx
      .selectFrom('governance_blocks')
      .select(['id', 'kind', 'value'])
      .where('scope', '=', scope)
      .where(ownerColumn, '=', ownerId)
      .execute();
    const gone = existing.filter((row) => !wanted.has(key(row))).map((row) => row.id);
    if (gone.length > 0) await trx.deleteFrom('governance_blocks').where('id', 'in', gone).execute();
    const have = new Set(existing.map(key));
    const added = [...wanted.values()].filter((block) => !have.has(key(block)));
    if (added.length > 0) {
      await trx
        .insertInto('governance_blocks')
        .values(
          added.map((block) => ({
            scope,
            org_id: scope === 'org' ? ownerId : null,
            project_id: scope === 'project' ? ownerId : null,
            kind: block.kind,
            value: block.value,
            created_by: userId,
            created_at: now,
          })),
        )
        .execute();
    }
  });
}

export async function loadPolicy(
  db: Kysely<CoreTables>,
  orgId: string | null,
): Promise<{ readonly policy: AiPolicy; readonly stored: boolean; readonly updatedAt: Date | null }> {
  if (orgId === null || !isUuid(orgId)) return { policy: OPEN_POLICY, stored: false, updatedAt: null };
  const row = await governanceDb(db)
    .selectFrom('ai_policies')
    .selectAll()
    .where('org_id', '=', orgId)
    .executeTakeFirst();
  if (row === undefined) return { policy: OPEN_POLICY, stored: false, updatedAt: null };
  return {
    policy: {
      allowedVendors: row.allowed_vendors === null ? null : (row.allowed_vendors as AiVendorId[]),
      allowedModels: row.allowed_models,
      maxTier: row.max_tier,
      monthlyUsdCeiling: row.monthly_usd_ceiling === null ? null : Number(row.monthly_usd_ceiling),
    },
    stored: true,
    updatedAt: row.updated_at,
  };
}

export async function savePolicy(
  db: Kysely<CoreTables>,
  orgId: string,
  policy: AiPolicy,
  userId: string,
  now: Date,
): Promise<void> {
  const values = {
    allowed_vendors: policy.allowedVendors === null ? null : [...new Set(policy.allowedVendors)],
    allowed_models: policy.allowedModels === null ? null : [...new Set(policy.allowedModels)],
    max_tier: policy.maxTier,
    monthly_usd_ceiling: policy.monthlyUsdCeiling,
    updated_by: userId,
    updated_at: now,
  };
  await governanceDb(db)
    .insertInto('ai_policies')
    .values({ org_id: orgId, ...values })
    .onConflict((oc) => oc.column('org_id').doUpdateSet(values))
    .execute();
}

/** The organisation's model spend this calendar month (UTC), from the ledger's priced rows. */
export async function monthSpend(db: Kysely<CoreTables>, orgId: string | null, now: Date): Promise<number> {
  if (orgId === null || !isUuid(orgId)) return 0;
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const result = await sql<{ total: string | null }>`
    select cast(sum(cost_usd) as text) as total from ai_ledger
     where org_id = ${orgId} and created_at >= ${from}`.execute(db);
  return Number(result.rows[0]?.total ?? 0);
}

// ── the trail ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface TrailEntry {
  readonly orgId: string | null;
  readonly userId: string | null;
  readonly projectId: string | null;
  readonly surface: DataTrailSurface;
  readonly surfaceId?: string | null;
  readonly sessionId?: string | null;
  readonly destinationKind: DataTrailDestinationKind;
  /** The vendor or host only: never a URL, a query or a path. */
  readonly destination: string;
  readonly outcome: DataTrailOutcome;
  readonly detail?: string | null;
  readonly bytes?: number | null;
  readonly at: Date;
}

export const TRAIL_RETENTION_DAYS = 180;
const PRUNE_EVERY_MS = 60 * 60_000;
let lastPrune = 0;

const uuidOrNull = (value: string | null | undefined): string | null =>
  value !== null && value !== undefined && isUuid(value) ? value : null;

function rowOf(entry: TrailEntry) {
  return {
    org_id: uuidOrNull(entry.orgId),
    user_id: uuidOrNull(entry.userId),
    project_id: uuidOrNull(entry.projectId),
    surface: entry.surface,
    surface_id: entry.surfaceId ?? null,
    session_id: entry.sessionId ?? null,
    destination_kind: entry.destinationKind,
    destination: entry.destination.slice(0, 260),
    outcome: entry.outcome,
    detail: entry.detail === null || entry.detail === undefined ? null : entry.detail.slice(0, 500),
    bytes: entry.bytes ?? null,
    at: entry.at,
  };
}

/** Writes trail rows; returns how many were written (0 when the write failed: `onError` hears why). */
export async function recordTrail(
  db: Kysely<CoreTables>,
  entries: readonly TrailEntry[],
  onError?: (error: unknown) => void,
): Promise<number> {
  if (entries.length === 0) return 0;
  // Inside a person's transaction (a model call's), a failed insert would abort everything after it, the ledger
  // row's commit included: a savepoint keeps the failure to this write.
  const guarded = db.isTransaction;
  try {
    if (guarded) await sql`savepoint data_trail_write`.execute(db);
    await governanceDb(db).insertInto('data_trail').values(entries.map(rowOf)).execute();
    if (guarded) await sql`release savepoint data_trail_write`.execute(db);
    return entries.length;
  } catch (error) {
    if (guarded) await sql`rollback to savepoint data_trail_write`.execute(db).catch(() => undefined);
    onError?.(error);
    return 0;
  }
}

/** Prunes rows past the retention, at most once an hour per process (system handle). */
export async function pruneTrail(db: Kysely<CoreTables>, now: Date): Promise<void> {
  if (now.getTime() - lastPrune < PRUNE_EVERY_MS) return;
  lastPrune = now.getTime();
  const cutoff = new Date(now.getTime() - TRAIL_RETENTION_DAYS * 86_400_000);
  await governanceDb(db).deleteFrom('data_trail').where('at', '<', cutoff).execute();
}

/** Whether this database has the governance tables (a server built without the module has none). */
export async function governancePresent(db: Kysely<CoreTables>): Promise<boolean> {
  const found = await sql<{ n: number }>`select count(*) as n from sqlite_master
    where type = 'table' and name = 'data_trail'`.execute(db);
  return (found.rows[0]?.n ?? 0) > 0;
}
