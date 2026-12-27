/** The hooks tables (./migrations/0001_code_hooks.sql) and the handle the service queries them through. */
import type { Generated, Kysely, Selectable } from 'kysely';
import type { HookDecision, HookEvent } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type HookTables = {
  code_hooks: {
    id: Generated<string>;
    project_id: string;
    event: HookEvent;
    matcher: string | null;
    command: string;
    command_sha256: string;
    timeout_ms: number;
    required: boolean;
    enabled: boolean;
    source: 'manual' | 'import';
    imported_from: string | null;
    reviewed_by: string | null;
    reviewed_at: Date | null;
    reviewed_command_sha256: string | null;
    created_by: string | null;
    created_at: Date;
    updated_at: Date;
  };
  code_hook_runs: {
    id: Generated<string>;
    project_id: string;
    hook_id: string | null;
    session_id: string;
    event: HookEvent;
    decision: HookDecision;
    reason: string | null;
    outcome: 'ran' | 'timeout' | 'crashed';
    detail: string | null;
    duration_ms: number;
    ran_at: Date;
  };
};

/** The reviewer's name, from the auth module's table. */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type UserNames = { users: { id: string; display_name: string } };

export type HooksDb = Kysely<CoreTables & HookTables & UserNames>;
export const hooksDb = (db: Kysely<CoreTables>): HooksDb => db.$extendTables<HookTables & UserNames>();
export type HookRow = Selectable<HookTables['code_hooks']>;
