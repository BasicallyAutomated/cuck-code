/**
 * The audit log: appending (the `recordAudit` hook, chained: ./chain.ts), reading with filters, exporting, and
 * verifying the chain. Reads run in the tenant transaction (row-level security: the current organisation's log).
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import {
  AUDIT_CSV_HEADER,
  AUDIT_EXPORT_MIME,
  auditCsvRow,
  auditExportFileName,
  type AuditEvent,
  type AuditExport,
  type AuditFilters,
  type CursorPage,
  type ExportAuditEventsRequest,
  type ListAuditEventsQuery,
  type VerifyAuditLogResult,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { keysetPage } from '../../core/db/paging.ts';
import { containsInsensitive, containsPattern } from '../../core/db/portable.ts';
import { validation } from '../../core/errors.ts';
import type { AuditEntry } from '../../core/events.ts';
import type { AppServices } from '../../core/module.ts';
import { chainHash, GENESIS } from './chain.ts';
import { AUDIT_COLUMNS, auditDb, toAuditEvent, type AuditDb } from './repo.ts';

/** The `recordAudit` hook: appends one event to the organisation's chain, in the caller's transaction. */
export async function record(db: Kysely<CoreTables>, entry: AuditEntry, services: AppServices): Promise<void> {
  // The head row's lock orders concurrent appends; it only holds inside a transaction (SQLite: the one connection's
  // transaction is alone already).
  if (!db.isTransaction) {
    await db.transaction().execute((trx) => record(trx, entry, services));
    return;
  }
  const adb = auditDb(db);
  await adb
    .insertInto('audit_heads')
    .values({ org_id: entry.orgId, seq: 0, hash: GENESIS })
    .onConflict((oc) => oc.column('org_id').doNothing())
    .execute();
  const head = await adb
    .selectFrom('audit_heads')
    .select(['seq', 'hash'])
    .where('org_id', '=', entry.orgId)
    .executeTakeFirstOrThrow();
  const seq = head.seq + 1;
  // Stored as JSON: hash what will be read back (no undefined, no Date objects).
  const details: unknown = JSON.parse(JSON.stringify(entry.details ?? {}));
  const fields = {
    orgId: entry.orgId,
    seq,
    at: services.now(),
    action: entry.action,
    actorId: entry.actorId,
    actorName: entry.actorName,
    targetKind: entry.targetKind,
    targetId: entry.targetId,
    targetLabel: entry.targetLabel,
    ipAddress: entry.ipAddress ?? null,
    details,
  };
  const hash = chainHash(fields, head.hash);
  await adb
    .insertInto('audit_events')
    .values({
      id: randomUUID(),
      org_id: entry.orgId,
      seq,
      at: fields.at,
      action: entry.action,
      actor_id: entry.actorId,
      actor_name: entry.actorName,
      target_kind: entry.targetKind,
      target_id: entry.targetId,
      target_label: entry.targetLabel,
      ip_address: fields.ipAddress,
      details: JSON.stringify(details),
      prev_hash: head.hash,
      hash,
    })
    .execute();
  await adb.updateTable('audit_heads').set({ seq, hash }).where('org_id', '=', entry.orgId).execute();
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The start of a `YYYY-MM-DD` day (UTC: the server does not know the user's zone), or `validation`. */
function dayStart(day: string, what: string): Date {
  const start = new Date(`${day}T00:00:00.000Z`);
  if (!DAY.test(day) || Number.isNaN(start.getTime()) || start.toISOString().slice(0, 10) !== day) {
    throw validation(`\`${what}\` must be a day (YYYY-MM-DD).`);
  }
  return start;
}

/** The query with the filters applied (dates are UTC days, inclusive). */
function filtered(db: AuditDb, filters: AuditFilters) {
  let query = db.selectFrom('audit_events').select(AUDIT_COLUMNS);
  if (filters.action !== undefined) query = query.where('action', '=', filters.action);
  if (filters.actorId !== undefined) query = query.where('actor_id', '=', filters.actorId);
  if (filters.from !== undefined) query = query.where('at', '>=', dayStart(filters.from, 'from'));
  if (filters.to !== undefined) {
    query = query.where('at', '<', new Date(dayStart(filters.to, 'to').getTime() + 86_400_000));
  }
  const needle = filters.q?.trim() ?? '';
  if (needle !== '') {
    const pattern = containsPattern(needle);
    query = query.where((eb) =>
      eb.or([
        containsInsensitive(db, eb.ref('actor_name'), pattern),
        containsInsensitive(db, eb.ref('target_label'), pattern),
      ]),
    );
  }
  return query;
}

export async function listEvents(db: AuditDb, query: ListAuditEventsQuery): Promise<CursorPage<AuditEvent>> {
  return keysetPage(
    query,
    [
      { ref: 'at', kind: 'timestamp' },
      { ref: 'id', kind: 'uuid' },
    ],
    (slice) => filtered(db, query).where(slice.where).orderBy(slice.order).limit(slice.limit).execute(),
    (row) => [row.at, row.id],
    toAuditEvent,
  );
}

/** Every matching event, newest first, as a file; recorded in the log itself (`audit.exported`). */
export async function exportEvents(
  db: AuditDb,
  services: AppServices,
  principal: Principal,
  orgId: string,
  request: ExportAuditEventsRequest,
  ipAddress: string | null,
): Promise<AuditExport> {
  const { format, ...filters } = request;
  const max = services.config.AUDIT_EXPORT_MAX_EVENTS;
  const rows = await filtered(db, filters)
    .orderBy('at', 'desc')
    .orderBy('id', 'desc')
    .limit(max + 1)
    .execute();
  if (rows.length > max) throw validation(`More than ${String(max)} events match: narrow the filters.`);
  const events = rows.map(toAuditEvent);
  const content =
    format === 'csv'
      ? [AUDIT_CSV_HEADER.join(','), ...events.map(auditCsvRow)].join('\n')
      : JSON.stringify(events, null, 2);
  const org = await db.selectFrom('orgs').select('name').where('id', '=', orgId).executeTakeFirst();
  await record(
    db,
    {
      orgId,
      action: 'audit.exported',
      actorId: principal.userId,
      actorName: principal.displayName,
      targetKind: 'org',
      targetId: orgId,
      targetLabel: org?.name ?? '',
      ipAddress,
      details: { format, filters, eventCount: events.length },
    },
    services,
  );
  const day = services.now().toISOString().slice(0, 10);
  return {
    fileName: auditExportFileName(format, day),
    mimeType: AUDIT_EXPORT_MIME[format],
    content,
    eventCount: events.length,
  };
}

const VERIFY_BATCH = 1000;

/** Re-computes the organisation's whole chain, oldest first. */
export async function verifyChain(db: AuditDb, services: AppServices, orgId: string): Promise<VerifyAuditLogResult> {
  let expectedSeq = 1;
  let prevHash = GENESIS;
  let count = 0;
  let firstBroken: string | null = null;
  let broken = false;
  for (;;) {
    const rows = await db
      .selectFrom('audit_events')
      .selectAll()
      .where('org_id', '=', orgId)
      .where('seq', '>=', expectedSeq)
      .orderBy('seq')
      .limit(VERIFY_BATCH)
      .execute();
    for (const row of rows) {
      count += 1;
      const seq = row.seq;
      const recomputed = chainHash(
        {
          orgId: row.org_id,
          seq,
          at: row.at,
          action: row.action,
          actorId: row.actor_id,
          actorName: row.actor_name,
          targetKind: row.target_kind,
          targetId: row.target_id,
          targetLabel: row.target_label,
          ipAddress: row.ip_address,
          details: row.details,
        },
        row.prev_hash,
      );
      // A gap (a deleted row), a link to anything but the previous hash, or a changed field.
      if (seq !== expectedSeq || row.prev_hash !== prevHash || recomputed !== row.hash) {
        broken = true;
        firstBroken ??= row.id;
      }
      expectedSeq = seq + 1;
      prevHash = row.hash;
    }
    if (rows.length < VERIFY_BATCH) break;
  }
  // The head remembers the newest link: events removed from the end show here.
  const head = await db
    .selectFrom('audit_heads')
    .select(['seq', 'hash'])
    .where('org_id', '=', orgId)
    .executeTakeFirst();
  if (head !== undefined && (head.seq !== expectedSeq - 1 || head.hash !== prevHash)) broken = true;
  if (head === undefined && count > 0) broken = true;
  return {
    status: broken ? 'broken' : 'intact',
    eventCount: count,
    checkedAt: services.now().toISOString(),
    headHash: count === 0 ? null : prevHash,
    firstBrokenEventId: firstBroken,
  };
}
