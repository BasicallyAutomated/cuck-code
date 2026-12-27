/**
 * Orphan records that outlive the hub (ledger A3.27): the fleet's `OrphanWatch` (server/features/fleet/orphans.ts)
 * writes every record it makes or settles here, and reads them back when the fleet starts, so a restart between an
 * owner's death and its re-attach forgets nothing — the board still lists the orphan and what happened to it, and a
 * result's stored log is still named for whoever re-attaches. Table `machine_job_orphans` (./migrations/0003, server
 * mode only), system scope like the rest of the fleet's tables; only the newest `KEEP_ORPHANS` are kept.
 */
import type { Kysely } from 'kysely';
import type { OrphanOutcome, OrphanRecord, OrphanStore } from '../fleet/orphans.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type OrphanTables = {
  machine_job_orphans: {
    job_id: string;
    machine_id: string;
    label: string;
    serves: 'result' | 'owner';
    lease_id: string;
    orphaned_at: Date;
    outcome: OrphanOutcome;
    outcome_at: Date;
    grace_ends_at: Date | null;
    log_ref: string | null;
    reattached_by: string | null;
  };
};

export const KEEP_ORPHANS = 50;

export function orphanStore(db: Kysely<OrphanTables>): OrphanStore {
  return {
    async load() {
      const rows = await db
        .selectFrom('machine_job_orphans')
        .selectAll()
        .orderBy('orphaned_at', 'desc')
        .limit(KEEP_ORPHANS)
        .execute();
      return rows.map((row): OrphanRecord => ({
        jobId: row.job_id,
        machineId: row.machine_id,
        label: row.label,
        serves: row.serves,
        leaseId: row.lease_id,
        orphanedAt: new Date(row.orphaned_at),
        outcome: row.outcome,
        outcomeAt: new Date(row.outcome_at),
        graceEndsAt: row.grace_ends_at === null ? null : new Date(row.grace_ends_at),
        logRef: row.log_ref,
        reattachedBy: row.reattached_by,
      }));
    },
    async save(record) {
      const row = {
        job_id: record.jobId,
        machine_id: record.machineId,
        label: record.label,
        serves: record.serves,
        lease_id: record.leaseId,
        orphaned_at: record.orphanedAt,
        outcome: record.outcome,
        outcome_at: record.outcomeAt,
        grace_ends_at: record.graceEndsAt,
        log_ref: record.logRef,
        reattached_by: record.reattachedBy,
      };
      await db
        .insertInto('machine_job_orphans')
        .values(row)
        .onConflict((conflict) =>
          conflict.column('job_id').doUpdateSet({
            lease_id: row.lease_id,
            orphaned_at: row.orphaned_at,
            outcome: row.outcome,
            outcome_at: row.outcome_at,
            grace_ends_at: row.grace_ends_at,
            log_ref: row.log_ref,
            reattached_by: row.reattached_by,
          }),
        )
        .execute();
    },
    async prune(keep) {
      const kept = db.selectFrom('machine_job_orphans').select('job_id').orderBy('orphaned_at', 'desc').limit(keep);
      await db.deleteFrom('machine_job_orphans').where('job_id', 'not in', kept).execute();
    },
  };
}
