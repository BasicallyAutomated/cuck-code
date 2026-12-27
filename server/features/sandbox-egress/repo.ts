/** The sandbox egress log's tables (./migrations/0001_sandbox_egress.sql) and the handle the store queries them through. */
import type { Generated, Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type SandboxEgressTables = {
  sandbox_egress_log: {
    id: Generated<string>;
    project_id: string;
    runner_id: string;
    sandbox_id: string;
    request_id: string;
    method: string;
    host: string;
    port: number;
    route: string | null;
    decision: 'allowed' | 'refused';
    reason: string;
    status: number | null;
    /** bigint: the driver answers a string. */
    bytes_up: number | string;
    bytes_down: number | string;
    canary: string | null;
    started_at: Date;
    duration_ms: number;
    received_at: Date;
  };
  sandbox_egress_drops: {
    runner_id: string;
    dropped: number;
    received_at: Date;
  };
};

export type EgressDb = Kysely<CoreTables & SandboxEgressTables>;
export const egressDb = (db: Kysely<CoreTables>): EgressDb => db.$extendTables<SandboxEgressTables>();
