/**
 * The fleet module's table, in the system scope (server-wide data, behind the module's admin check). The database
 * enforces the two rules that must never be lost: a reservation that is on is complete, and the hub host's is on
 * (./migrations/0001_fleet.sql). The service refuses first, with a readable error; the check is the backstop.
 */
import type { Kysely } from 'kysely';
import type { Reservation } from './admission.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type FleetTables = {
  fleet_machines: {
    id: string;
    label: string;
    is_hub: boolean;
    reservation_on: boolean;
    memory_bytes: string | number | null;
    cores: string | number | null;
    max_jobs: number | null;
    updated_at: Date;
    updated_by: string | null;
  };
};

export type FleetDb = Kysely<FleetTables>;

export interface MachineRow {
  readonly id: string;
  readonly label: string;
  readonly isHub: boolean;
  readonly reservation: Reservation | null;
}

const toRow = (row: FleetTables['fleet_machines']): MachineRow => ({
  id: row.id,
  label: row.label,
  isHub: row.is_hub,
  reservation:
    row.reservation_on && row.memory_bytes !== null && row.cores !== null && row.max_jobs !== null
      ? { memoryBytes: Number(row.memory_bytes), cores: Number(row.cores), maxJobs: row.max_jobs }
      : null,
});

export async function listMachines(db: FleetDb): Promise<readonly MachineRow[]> {
  const rows = await db.selectFrom('fleet_machines').selectAll().orderBy('is_hub', 'desc').orderBy('id').execute();
  return rows.map(toRow);
}

/** Creates the hub host's row with `fallback` when there is none; answers the stored one otherwise. */
export async function ensureHub(
  db: FleetDb,
  fallback: { readonly label: string; readonly reservation: Reservation },
): Promise<MachineRow> {
  await db
    .insertInto('fleet_machines')
    .values({
      id: 'hub',
      label: fallback.label,
      is_hub: true,
      reservation_on: true,
      memory_bytes: fallback.reservation.memoryBytes,
      cores: fallback.reservation.cores,
      max_jobs: fallback.reservation.maxJobs,
      updated_at: new Date(),
      updated_by: null,
    })
    .onConflict((conflict) => conflict.column('id').doNothing())
    .execute();
  const row = await db.selectFrom('fleet_machines').selectAll().where('id', '=', 'hub').executeTakeFirstOrThrow();
  return toRow(row);
}

/** A machine seen for the first time (a runner connected): monitored only until someone opts it in. */
export async function ensureMachine(db: FleetDb, id: string, label: string): Promise<MachineRow> {
  await db
    .insertInto('fleet_machines')
    .values({
      id,
      label,
      is_hub: false,
      reservation_on: false,
      memory_bytes: null,
      cores: null,
      max_jobs: null,
      updated_at: new Date(),
      updated_by: null,
    })
    .onConflict((conflict) => conflict.column('id').doNothing())
    .execute();
  return toRow(await db.selectFrom('fleet_machines').selectAll().where('id', '=', id).executeTakeFirstOrThrow());
}

export async function saveReservation(
  db: FleetDb,
  id: string,
  reservation: Reservation | null,
  by: string,
): Promise<MachineRow | null> {
  const row = await db
    .updateTable('fleet_machines')
    .set({
      reservation_on: reservation !== null,
      memory_bytes: reservation?.memoryBytes ?? null,
      cores: reservation?.cores ?? null,
      max_jobs: reservation?.maxJobs ?? null,
      updated_at: new Date(),
      updated_by: by,
    })
    .where('id', '=', id)
    .returningAll()
    .executeTakeFirst();
  return row === undefined ? null : toRow(row);
}
