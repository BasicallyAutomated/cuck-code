/** The schedules module's tables (./migrations/0001_schedules.sql) and their contract views. */
import type { ColumnType, Kysely, Selectable } from 'kysely';
import type {
  CodeSchedule,
  CodeScheduleHours,
  CodeScheduleKind,
  CodeScheduleMode,
  CodeScheduleRun,
} from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { WorkQueueTables } from '../work-queue/repo.ts';
import type { ScheduleDef } from './service.ts';

/** A jsonb column: read parsed (the old hosted database) or as text (SQLite), written as its JSON text. */
type Json<T> = ColumnType<T | string, string | null, string | null>;
/** A bigint column: the old hosted database hands it back as text, SQLite as a number. */
type BigIntColumn = ColumnType<string | number | null, number | null, number | null>;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type SchedulesTables = {
  code_schedules: {
    id: string;
    user_id: string;
    org_id: string | null;
    project_id: string;
    kind: CodeScheduleKind;
    prompt: string;
    cron: string;
    utc_offset_minutes: number;
    business_hours: Json<CodeScheduleHours | null>;
    mode: CodeScheduleMode;
    enabled: boolean;
    max_runs: number | null;
    runs: number;
    last_slot: BigIntColumn;
    created_at: Date;
    updated_at: Date;
  };
  code_schedule_runs: {
    id: string;
    schedule_id: string;
    user_id: string;
    project_id: string;
    slot: ColumnType<string | number, number, number>;
    session_id: string | null;
    fired_at: Date;
  };
};

export type SchedulesDb = Kysely<CoreTables & SchedulesTables & WorkQueueTables>;
export type ScheduleRow = Selectable<SchedulesTables['code_schedules']>;
export type ScheduleRunRow = Selectable<SchedulesTables['code_schedule_runs']>;

export const schedulesDb = (db: Kysely<CoreTables>): SchedulesDb =>
  db.$extendTables<SchedulesTables & WorkQueueTables>();

const num = (value: string | number | null): number | null => (value === null ? null : Number(value));

export function hoursOf(row: ScheduleRow): CodeScheduleHours | null {
  const raw = row.business_hours;
  if (raw === null) return null;
  return typeof raw === 'string' ? (JSON.parse(raw) as CodeScheduleHours | null) : raw;
}

/** The pure service's shape of a row (./service.ts). */
export function defOf(row: ScheduleRow): ScheduleDef {
  return {
    id: row.id,
    ownerId: row.user_id,
    projectId: row.project_id,
    prompt: row.prompt,
    spec: { expression: row.cron, utcOffsetMinutes: row.utc_offset_minutes, businessHours: hoursOf(row) },
    enabled: row.enabled,
    createdAt: row.created_at.getTime(),
    lastSlot: num(row.last_slot),
    maxRuns: row.max_runs,
    runs: row.runs,
  };
}

export function scheduleView(row: ScheduleRow): CodeSchedule {
  const last = num(row.last_slot);
  return {
    id: row.id,
    projectId: row.project_id,
    kind: row.kind,
    prompt: row.prompt,
    cron: row.cron,
    utcOffsetMinutes: row.utc_offset_minutes,
    businessHours: hoursOf(row),
    mode: row.mode,
    enabled: row.enabled,
    runs: row.runs,
    maxRuns: row.max_runs,
    lastSlotAt: last === null ? null : new Date(last).toISOString(),
    createdAt: row.created_at.toISOString(),
  };
}

export const scheduleRunView = (row: ScheduleRunRow): CodeScheduleRun => ({
  id: row.id,
  scheduleId: row.schedule_id,
  slotAt: new Date(Number(row.slot)).toISOString(),
  sessionId: row.session_id,
  firedAt: row.fired_at.toISOString(),
});
