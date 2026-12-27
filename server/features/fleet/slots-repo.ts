/** fleet_machine_slots (./migrations/0004_fleet_notes_alarms.sql): the slot holds set by hand (A3.28). */
import type { Kysely } from 'kysely';
import type { SlotPolicy } from './slots.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type FleetSlotsTables = {
  fleet_machine_slots: {
    machine_id: string;
    kept_slots: number;
    interactive_slots: number;
    updated_at: Date;
    updated_by: string | null;
  };
};

export type FleetSlotsDb = Kysely<FleetSlotsTables>;

export async function loadSlots(db: FleetSlotsDb): Promise<ReadonlyMap<string, SlotPolicy>> {
  const rows = await db.selectFrom('fleet_machine_slots').selectAll().execute();
  return new Map(rows.map((row) => [row.machine_id, { kept: row.kept_slots, interactive: row.interactive_slots }]));
}

/** Null goes back to the defaults (the row is removed). */
export async function saveSlots(
  db: FleetSlotsDb,
  machineId: string,
  slots: SlotPolicy | null,
  by: string | null,
): Promise<void> {
  if (slots === null) {
    await db.deleteFrom('fleet_machine_slots').where('machine_id', '=', machineId).execute();
    return;
  }
  const values = {
    machine_id: machineId,
    kept_slots: slots.kept,
    interactive_slots: slots.interactive,
    updated_at: new Date(),
    updated_by: by,
  };
  await db
    .insertInto('fleet_machine_slots')
    .values(values)
    .onConflict((conflict) => conflict.column('machine_id').doUpdateSet(values))
    .execute();
}
