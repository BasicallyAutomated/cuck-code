/**
 * Who holds which machine (accounts phase 5, 2026-12-01; ./migrations/0016). This app's admins hold every machine without a row;
 * anyone else holds only the machines assigned to them (./service.ts › levelOf reads `assignedMachines` at every
 * check, so an assignment or its removal holds from the next call on).
 *
 *  - `manual`: an admin assigned it (the machines API). Only an admin takes it away.
 *  - `stockyard`: the AutoHUB agent's Stockyard assignee, kept in step by its hub's offer when that hub turned it on
 *    (../app-link/stockyard.ts). At most one per machine, and it never replaces or removes a manual row: a person who
 *    already holds the machine by hand keeps that.
 *
 * The one rule a proof weakens is `assignmentSeams.holds` (production never changes it).
 */
import type { MachinesDb } from './repo.ts';

export type AssignmentOrigin = 'manual' | 'stockyard';

export interface MachineAssignment {
  readonly machineId: string;
  readonly userId: string;
  readonly origin: AssignmentOrigin;
  /** Who assigned it (a person's id, `stockyard:<link>`), or null. */
  readonly assignedBy: string | null;
  readonly assignedAt: Date;
}

/** The rule a proof weakens (production never changes it). */
export interface AssignmentSeams {
  /** Whether a person holds a machine: an admin always, anyone else only one assigned to them. */
  holds(admin: boolean, assigned: boolean): boolean;
}
const realSeams = (): AssignmentSeams => ({ holds: (admin, assigned) => admin || assigned });
export const assignmentSeams: AssignmentSeams = realSeams();
export function resetAssignmentSeams(): void {
  Object.assign(assignmentSeams, realSeams());
}

const originOf = (value: string): AssignmentOrigin => (value === 'stockyard' ? 'stockyard' : 'manual');

/** The machines assigned to `userId`, each with how (its level's reason says so: ./service.ts › `#personal`). */
export async function assignedMachines(db: MachinesDb, userId: string): Promise<ReadonlyMap<string, AssignmentOrigin>> {
  const rows = await db
    .selectFrom('machine_assignments')
    .select(['machine_id', 'origin'])
    .where('user_id', '=', userId)
    .execute();
  return new Map(rows.map((row) => [row.machine_id, originOf(row.origin)]));
}

/** Who holds `machineId` by assignment, in the order assigned. */
export async function holdersOf(db: MachinesDb, machineId: string): Promise<readonly MachineAssignment[]> {
  return (
    await db
      .selectFrom('machine_assignments')
      .selectAll()
      .where('machine_id', '=', machineId)
      .orderBy('assigned_at')
      .orderBy('user_id')
      .execute()
  ).map((row) => ({
    machineId: row.machine_id,
    userId: row.user_id,
    origin: originOf(row.origin),
    assignedBy: row.assigned_by,
    assignedAt: row.assigned_at,
  }));
}

/** Whether `userId` is a person of this app (enabled or not: an assignment outlives a pause). */
export async function personExists(db: MachinesDb, userId: string): Promise<boolean> {
  return (await db.selectFrom('users').select('id').where('id', '=', userId).executeTakeFirst()) !== undefined;
}

/** An admin's assignment: the person holds the machine by hand from now on (a Stockyard row of theirs becomes one). */
export async function assignByHand(
  db: MachinesDb,
  machineId: string,
  userId: string,
  by: string,
  at: Date,
): Promise<void> {
  const values = { origin: 'manual', assigned_by: by, assigned_at: at };
  await db
    .insertInto('machine_assignments')
    .values({ machine_id: machineId, user_id: userId, ...values })
    .onConflict((conflict) => conflict.columns(['machine_id', 'user_id']).doUpdateSet(values))
    .execute();
}

/** Takes the person's assignment away (whatever its origin); whether there was one. */
export async function unassign(db: MachinesDb, machineId: string, userId: string): Promise<boolean> {
  const rows = await db
    .deleteFrom('machine_assignments')
    .where('machine_id', '=', machineId)
    .where('user_id', '=', userId)
    .returning('user_id')
    .execute();
  return rows.length > 0;
}

/** The machines assigned to `userId` (not revoked), with their names, in the order assigned. */
export async function machinesAssignedTo(
  db: MachinesDb,
  userId: string,
): Promise<readonly (MachineAssignment & { readonly name: string })[]> {
  const rows = await db
    .selectFrom('machine_assignments')
    .innerJoin('machines', 'machines.id', 'machine_assignments.machine_id')
    .select([
      'machine_assignments.machine_id as machine_id',
      'machine_assignments.origin as origin',
      'machine_assignments.assigned_by as assigned_by',
      'machine_assignments.assigned_at as assigned_at',
      'machines.name as name',
    ])
    .where('machine_assignments.user_id', '=', userId)
    .where('machines.revoked_at', 'is', null)
    .orderBy('machine_assignments.assigned_at')
    .orderBy('machine_assignments.machine_id')
    .execute();
  return rows.map((row) => ({
    machineId: row.machine_id,
    userId,
    origin: originOf(row.origin),
    assignedBy: row.assigned_by,
    assignedAt: row.assigned_at,
    name: row.name,
  }));
}
/**
 * Keeps exactly the Stockyard holder `userId` on `machineId` (null: none): every other Stockyard row of the machine
 * goes, and the holder gets one unless they already hold it (by hand, which stays manual). Never touches a manual row.
 * Answers who lost a Stockyard hold and whether one was added.
 */
export async function keepStockyardHolder(
  db: MachinesDb,
  machineId: string,
  userId: string | null,
  by: string,
  at: Date,
): Promise<{ readonly removed: readonly string[]; readonly added: boolean }> {
  let stale = db
    .deleteFrom('machine_assignments')
    .where('machine_id', '=', machineId)
    .where('origin', '=', 'stockyard');
  if (userId !== null) stale = stale.where('user_id', '!=', userId);
  const removed = (await stale.returning('user_id').execute()).map((row) => row.user_id);
  if (userId === null) return { removed, added: false };
  const added = await db
    .insertInto('machine_assignments')
    .values({ machine_id: machineId, user_id: userId, origin: 'stockyard', assigned_by: by, assigned_at: at })
    .onConflict((conflict) => conflict.columns(['machine_id', 'user_id']).doNothing())
    .returning('user_id')
    .execute();
  return { removed, added: added.length > 0 };
}

/**
 * Takes away the Stockyard holds the link `linkId` made (`assigned_by` `stockyard:<linkId>`) on every machine but
 * `keep` (its hub turned auto-assign off, an agent left its offer, the link was unpaired). Never a manual row. Answers
 * each machine and person that lost one.
 */
export async function dropStockyardHolds(
  db: MachinesDb,
  linkId: string,
  keep: readonly string[],
): Promise<readonly { readonly machineId: string; readonly userId: string }[]> {
  let stale = db
    .deleteFrom('machine_assignments')
    .where('origin', '=', 'stockyard')
    .where('assigned_by', '=', stockyardBy(linkId));
  if (keep.length > 0) stale = stale.where('machine_id', 'not in', [...keep]);
  return (await stale.returning(['machine_id', 'user_id']).execute()).map((row) => ({
    machineId: row.machine_id,
    userId: row.user_id,
  }));
}

/** Who a link's Stockyard holds are assigned by. */
export const stockyardBy = (linkId: string): string => `stockyard:${linkId}`;
