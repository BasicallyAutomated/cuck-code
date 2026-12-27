/**
 * fleet_schedules and fleet_learned_requests (./migrations/0002_fleet_schedules.sql), in the system scope like
 * ./repo.ts. A schedule's windows are JSON in a text column (both dialects): parsed with zod on read, so a hand-edited
 * row that no longer makes sense is read as "no schedule" and logged, never applied half-way.
 */
import type { Kysely } from 'kysely';
import * as z from 'zod';
import type { ResourceRequest } from './admission.ts';
import { chooseRequest, commandKey, type ChosenRequest, type Peak } from './learned.ts';
import { scheduleProblem, type ReservationSchedule } from './schedule.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type FleetScheduleTables = {
  fleet_schedules: {
    machine_id: string;
    time_zone: string;
    windows: string;
    updated_at: Date;
    updated_by: string | null;
  };
  fleet_learned_requests: {
    project_id: string;
    command: string;
    peak_memory_bytes: string | number;
    peak_cores: string | number;
    runs: number;
    updated_at: Date;
  };
};

export type FleetScheduleDb = Kysely<FleetScheduleTables>;

export const scheduleWindowSchema = z.object({
  id: z.string().min(1).max(40),
  days: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  startMinute: z.number().int().min(0).max(1439),
  endMinute: z.number().int().min(1).max(1440),
  reservation: z.object({
    memoryBytes: z.number().int().positive(),
    cores: z.number().positive().max(1024),
    maxJobs: z.number().int().positive().max(1000),
  }),
});
const windowsSchema = z.array(scheduleWindowSchema).max(24);

function parse(row: FleetScheduleTables['fleet_schedules']): ReservationSchedule | null {
  let raw: unknown;
  try {
    raw = JSON.parse(row.windows);
  } catch {
    return null;
  }
  const windows = windowsSchema.safeParse(raw);
  if (!windows.success) return null;
  const schedule = { timeZone: row.time_zone, windows: windows.data } as ReservationSchedule;
  return scheduleProblem(schedule) === null ? schedule : null;
}

export async function loadSchedules(db: FleetScheduleDb): Promise<ReadonlyMap<string, ReservationSchedule>> {
  const rows = await db.selectFrom('fleet_schedules').selectAll().execute();
  const map = new Map<string, ReservationSchedule>();
  for (const row of rows) {
    const schedule = parse(row);
    if (schedule !== null) map.set(row.machine_id, schedule);
  }
  return map;
}

/** Replaces a machine's schedule; null (or no windows) removes it. */
export async function saveSchedule(
  db: FleetScheduleDb,
  machineId: string,
  schedule: ReservationSchedule | null,
  by: string,
): Promise<void> {
  if (schedule === null || schedule.windows.length === 0) {
    await db.deleteFrom('fleet_schedules').where('machine_id', '=', machineId).execute();
    return;
  }
  const values = {
    machine_id: machineId,
    time_zone: schedule.timeZone,
    windows: JSON.stringify(schedule.windows),
    updated_at: new Date(),
    updated_by: by,
  };
  await db
    .insertInto('fleet_schedules')
    .values(values)
    .onConflict((conflict) =>
      conflict.column('machine_id').doUpdateSet({
        time_zone: values.time_zone,
        windows: values.windows,
        updated_at: values.updated_at,
        updated_by: values.updated_by,
      }),
    )
    .execute();
}

export async function loadPeak(db: FleetScheduleDb, projectId: string, command: string): Promise<Peak | null> {
  const row = await db
    .selectFrom('fleet_learned_requests')
    .select(['peak_memory_bytes', 'peak_cores'])
    .where('project_id', '=', projectId)
    .where('command', '=', command)
    .executeTakeFirst();
  return row === undefined ? null : { memoryBytes: Number(row.peak_memory_bytes), cores: Number(row.peak_cores) };
}

/** FleetCore.requestFor's arguments: a project's command, the default request, and an override (wins per field). */
export type RequestForArgs = [
  projectId: string | null,
  command: string | null,
  fallback: ResourceRequest,
  override?: Partial<ResourceRequest> | null,
];

/** A project's command's request: an override, else learned (the last peak + margin), else `fallback`. */
export async function requestFor(db: FleetScheduleDb, ...args: RequestForArgs): Promise<ChosenRequest> {
  const [projectId, command, fallback, override = null] = args;
  const peak = projectId === null || command === null ? null : await loadPeak(db, projectId, commandKey(command));
  return chooseRequest({ override, peak, fallback });
}

/** Records the peak of the run that just ended (the LAST run's peak: it replaces the one before). */
export async function savePeak(db: FleetScheduleDb, projectId: string, command: string, peak: Peak): Promise<void> {
  const memory = Math.max(1, Math.round(peak.memoryBytes));
  const cores = Math.round(peak.cores * 100) / 100;
  const existing = await db
    .selectFrom('fleet_learned_requests')
    .select('runs')
    .where('project_id', '=', projectId)
    .where('command', '=', command)
    .executeTakeFirst();
  if (existing === undefined) {
    await db
      .insertInto('fleet_learned_requests')
      .values({
        project_id: projectId,
        command,
        peak_memory_bytes: memory,
        peak_cores: cores,
        runs: 1,
        updated_at: new Date(),
      })
      .onConflict((conflict) => conflict.columns(['project_id', 'command']).doNothing())
      .execute();
    return;
  }
  await db
    .updateTable('fleet_learned_requests')
    .set({ peak_memory_bytes: memory, peak_cores: cores, runs: existing.runs + 1, updated_at: new Date() })
    .where('project_id', '=', projectId)
    .where('command', '=', command)
    .execute();
}
