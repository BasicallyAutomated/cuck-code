/**
 * The acceptance module's tables (./migrations: the approved criteria, the server's runs, the proposals, and the
 * file-state ledger), typed for Kysely. JSON columns are written as text and read either way (SQLite answers text).
 */
import type { ColumnType, Kysely } from 'kysely';
import type { FileStateOp } from '@cuckcode/agent-runtime/quality';
import type { AcceptanceChange, AcceptanceVerify } from '@cuckcode/agent-runtime/tools';
import type { CoreTables } from '../../core/db/database.ts';

type Json<T> = ColumnType<T, string, string>;

export const PROPOSAL_STATUSES = ['pending', 'accepted', 'dropped'] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type AcceptanceTables = {
  code_acceptance_items: {
    org_id: string;
    project_id: string;
    item_id: string;
    title: string;
    verify: Json<AcceptanceVerify | string>;
    criteria_hash: string;
    approved_by: string | null;
    approved_at: Date;
  };
  code_acceptance_runs: {
    id: string;
    org_id: string;
    project_id: string;
    item_id: string;
    criteria_hash: string;
    command: string;
    exit_code: number | null;
    output: string;
    session_id: string | null;
    at: Date;
  };
  code_acceptance_proposals: {
    id: string;
    org_id: string;
    project_id: string;
    change: Json<AcceptanceChange | string>;
    reason: string;
    status: ProposalStatus;
    session_id: string | null;
    proposed_at: Date;
    decided_by: string | null;
    decided_at: Date | null;
    outcome: string | null;
  };
  code_acceptance_lists: {
    org_id: string;
    project_id: string;
    init: string | null;
    smoke: string | null;
    spec: string | null;
    adopted_by: string | null;
    adopted_at: Date;
  };
  code_acceptance_writes: {
    org_id: string;
    project_id: string;
    tree: string;
    file: string;
    body: string;
    at: Date;
  };
  code_file_state: {
    id: string;
    org_id: string;
    project_id: string;
    session_id: string;
    turn_id: string;
    path: string;
    op: FileStateOp;
    why: string;
    seq: number;
    at: Date;
  };
};

export type AcceptanceDb = Kysely<CoreTables & AcceptanceTables>;

export const acceptanceDb = (db: Kysely<CoreTables>): AcceptanceDb => db.$extendTables<AcceptanceTables>();

/** A JSON column's value, whichever way the dialect answers it. */
export const jsonOf = <T>(value: T | string): T => (typeof value === 'string' ? (JSON.parse(value) as T) : value);

/** A timestamp column's value as a Date (SQLite answers ISO text). */
export const dateOf = (value: Date | string): Date => (value instanceof Date ? value : new Date(value));
