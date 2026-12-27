/** The safety-scan tables (./migrations/0001_safety_scans.sql) and the handle the services query them through. */
import type { Kysely } from 'kysely';
import type { AdvisorySeverity, SafetyTrigger, SafetyVerdict } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { CodeProjectTables } from '../code/projects-repo.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type SafetyTables = {
  safety_policies: { org_id: string; policy: unknown; set_by: string | null; set_at: Date };
  safety_advisories: {
    ecosystem: string;
    package: string;
    id: string;
    severity: AdvisorySeverity;
    summary: string;
    ranges: unknown;
    versions: unknown;
  };
  safety_advisory_db: { id: number; imported_at: Date; advisories: number };
  safety_scans: {
    id: string;
    org_id: string | null;
    project_id: string;
    trigger: SafetyTrigger;
    verdict: SafetyVerdict;
    findings: unknown;
    files_scanned: number;
    packages_scanned: number;
    advisory_db_at: Date | null;
    created_by: string | null;
    created_at: Date;
  };
};

export type SafetyDb = Kysely<CoreTables & CodeProjectTables & SafetyTables>;
export const safetyDb = (db: Kysely<CoreTables>): SafetyDb => db.$extendTables<CodeProjectTables & SafetyTables>();
