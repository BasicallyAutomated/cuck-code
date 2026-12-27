/** The triggers module's tables (./migrations/0001_automations.sql). */
import type { ColumnType, Kysely, Selectable } from 'kysely';
import type { TriggerAction, TriggerSource, WebhookDeliveryState } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { WorkQueueTables } from '../work-queue/repo.ts';

/** A jsonb column: read parsed, written as its JSON text. */
type Json<T> = ColumnType<T, string, string>;
/** A bigint column: the old hosted database hands it back as text. */
type BigIntColumn = ColumnType<string | null, number | null, number | null>;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type TriggersTables = {
  automation_triggers: {
    id: string;
    user_id: string;
    org_id: string | null;
    project_id: string;
    name: string;
    enabled: boolean;
    source: Json<TriggerSource>;
    action: Json<TriggerAction>;
    secret_sealed: string;
    secret_preview: string;
    last_slot: BigIntColumn;
    monitor_failures: number;
    monitor_episode: number;
    monitor_fired: boolean;
    monitor_healthy: boolean | null;
    monitor_checked_at: Date | null;
    last_fired_at: Date | null;
    created_at: Date;
    updated_at: Date;
  };
  automation_firings: {
    id: string;
    trigger_id: string;
    user_id: string;
    event_key: string;
    detail: Json<Readonly<Record<string, unknown>>>;
    session_id: string | null;
    fired_at: Date;
  };
  automation_outputs: {
    id: string;
    firing_id: string;
    trigger_id: string;
    user_id: string;
    project_id: string;
    position: number;
    kind: 'report' | 'notification' | 'task' | 'review_branch';
    title: string;
    body: string;
    ref: string | null;
    created_at: Date;
  };
  automation_deliveries: {
    id: string;
    firing_id: string;
    trigger_id: string;
    user_id: string;
    position: number;
    url: string;
    body: string;
    state: WebhookDeliveryState;
    attempts: number;
    last_status: number | null;
    last_error: string | null;
    next_attempt_at: Date | null;
    created_at: Date;
    updated_at: Date;
  };
};

export type TriggersDb = Kysely<CoreTables & TriggersTables & WorkQueueTables>;
export type TriggerRow = Selectable<TriggersTables['automation_triggers']>;
export type FiringRow = Selectable<TriggersTables['automation_firings']>;
export type DeliveryRow = Selectable<TriggersTables['automation_deliveries']>;

export const triggersDb = (db: Kysely<CoreTables>): TriggersDb => db.$extendTables<TriggersTables & WorkQueueTables>();

export function parsed<T>(value: T | string): T {
  return typeof value === 'string' ? (JSON.parse(value) as T) : value;
}

export const sourceOf = (row: TriggerRow): TriggerSource => parsed(row.source);
export const actionOf = (row: TriggerRow): TriggerAction => parsed(row.action);
