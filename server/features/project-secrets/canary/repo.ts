/** The canary trips table (../migrations/0002_canary_trips.sql) and the session columns a trip reads. */
import type { ColumnType, Kysely, Selectable } from 'kysely';
import type { CoreTables } from '../../../core/db/database.ts';

type Json<T> = ColumnType<T, string, string>;

export type CanarySource = 'egress' | 'model';
export type CanarySeenIn =
  'target' | 'headers' | 'body' | 'tunnel' | 'system' | 'message' | 'tool_result' | 'tool_input';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type CanaryTables = {
  project_canary_trips: {
    id: string;
    project_id: string;
    org_id: string | null;
    source: CanarySource;
    seen_in: CanarySeenIn;
    host: string | null;
    session_id: string | null;
    sandbox_id: string | null;
    killed_sessions: Json<readonly string[]>;
    attention_ids: Json<readonly string[]>;
    state: 'open' | 'cleared';
    tripped_at: Date;
    cleared_at: Date | null;
    cleared_by: string | null;
  };
};

export type CanaryDb = Kysely<CoreTables & CanaryTables>;
export const canaryDb = (db: Kysely<CoreTables>): CanaryDb => db.$extendTables<CanaryTables>();
export type TripRow = Selectable<CanaryTables['project_canary_trips']>;
