/** The supervisor's tables (./migrations/0001_supervisor.sql). */
import type {
  LedgerContext,
  SupervisorAction,
  SupervisorActionKind,
  SupervisorHealth,
  SupervisorSignal,
  SupervisorSignalKind,
} from '@cuckcode/agent-runtime';
import type { ColumnType, Kysely, Selectable } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { SupervisorProtectionValues } from '../../../src/api/contract/index.ts';
import type { SupervisorThresholds } from './rules.ts';

type Json<T> = ColumnType<T, string, string>;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type SupervisorTables = {
  supervisor_thresholds: {
    id: string;
    org_id: string;
    project_id: string;
    thresholds: Json<Partial<SupervisorThresholds>>;
    /** The layer's protection switches (./migrations/0002_supervisor_protections.sql; '{}' when left out). */
    protections: ColumnType<Partial<SupervisorProtectionValues>, string | undefined, string>;
    updated_by: string | null;
    updated_at: Date;
  };
  supervisor_targets: {
    target_key: string;
    user_id: string;
    org_id: string | null;
    project_id: string;
    session_id: string | null;
    target: Json<SupervisorSignal['target']>;
    signal: SupervisorSignalKind | null;
    last_action: SupervisorActionKind | null;
    last_action_at: Date | null;
    health: SupervisorHealth;
    judged_at: Date | null;
    model_override: string | null;
    hold_attention_id: string | null;
    updated_at: Date;
  };
  supervisor_events: {
    id: string;
    target_key: string;
    user_id: string;
    org_id: string | null;
    project_id: string;
    session_id: string | null;
    signal: Json<SupervisorSignal>;
    action: Json<SupervisorAction>;
    health: SupervisorHealth;
    ledger: Json<LedgerContext | null>;
    attention_id: string | null;
    at: Date;
  };
};

export type SupervisorDb = Kysely<CoreTables & SupervisorTables>;
export const supervisorDb = (db: Kysely<CoreTables>): SupervisorDb => db.$extendTables<SupervisorTables>();

export type TargetRow = Selectable<SupervisorTables['supervisor_targets']>;
export type EventRow = Selectable<SupervisorTables['supervisor_events']>;

/** A jsonb column as stored (pg answers objects; a text driver answers strings). */
export const json = <T>(value: T | string): T => (typeof value === 'string' ? (JSON.parse(value) as T) : value);
