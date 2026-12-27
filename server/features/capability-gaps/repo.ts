/** The capability-gaps tables (./migrations/0001_capability_gaps.sql) and the handle the service queries them through. */
import type { Generated, Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type CapabilityGapTables = {
  capability_gaps: {
    id: Generated<string>;
    org_id: string | null;
    user_id: string;
    fingerprint: string;
    wanted: string;
    blocked_by: string;
    report_count: Generated<number>;
    first_seen_at: Date;
    last_seen_at: Date;
    last_session_id: string | null;
  };
  capability_gap_summaries: {
    id: Generated<string>;
    scope: string;
    org_id: string | null;
    week_start: string;
    distinct_gaps: number;
    new_gaps: number;
    people: number;
    reports: number;
    top: unknown;
    created_at: Date;
  };
};

export type CapabilityGapsDb = Kysely<CoreTables & CapabilityGapTables>;
export const gapsDb = (db: Kysely<CoreTables>): CapabilityGapsDb => db.$extendTables<CapabilityGapTables>();

/**
 * Who a weekly summary is delivered to in the old hosted build: an organisation's members with a role (the orgs module's
 * tables), or the server admins. Named here (the columns it reads), so this module imports no cut one; local mode
 * delivers to its one person and reads none of them.
 */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type RecipientTables = {
  server_admins: { user_id: string };
  org_members: { org_id: string; user_id: string; role_id: string };
  org_roles: { org_id: string; id: string; permissions: string[] };
};
export const recipientsDb = (db: Kysely<CoreTables>) => db.$extendTables<RecipientTables>();
