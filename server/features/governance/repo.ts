/** The governance tables (./migrations/0001_governance.sql) and the handle the feature queries them through. */
import type { Generated, Kysely } from 'kysely';
import type {
  DataTrailDestinationKind,
  DataTrailOutcome,
  DataTrailSurface,
  GovernanceBlockKind,
  ModelTier,
  WebSearchProviderKind,
} from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type GovernanceTables = {
  ai_policies: {
    org_id: string;
    allowed_vendors: string[] | null;
    allowed_models: string[] | null;
    max_tier: ModelTier | null;
    /** numeric: the driver answers a string. */
    monthly_usd_ceiling: number | string | null;
    updated_by: string | null;
    updated_at: Date;
  };
  web_search_settings: {
    org_id: string;
    provider: WebSearchProviderKind;
    searxng_url: string | null;
    brave_sealed: string | null;
    brave_hint: string | null;
    updated_by: string | null;
    updated_at: Date;
  };
  governance_blocks: {
    id: Generated<string>;
    scope: 'org' | 'project';
    org_id: string | null;
    project_id: string | null;
    kind: GovernanceBlockKind;
    value: string;
    created_by: string | null;
    created_at: Date;
  };
  data_trail: {
    id: Generated<string>;
    org_id: string | null;
    user_id: string | null;
    project_id: string | null;
    surface: DataTrailSurface;
    surface_id: string | null;
    session_id: string | null;
    destination_kind: DataTrailDestinationKind;
    destination: string;
    outcome: DataTrailOutcome;
    detail: string | null;
    /** bigint: the driver answers a string. */
    bytes: number | string | null;
    at: Date;
  };
  /** Read only here: who set a block, whose trail row it is. */
  users: { id: string; display_name: string };
};

export type GovernanceDb = Kysely<CoreTables & GovernanceTables>;
export const governanceDb = (db: Kysely<CoreTables>): GovernanceDb => db.$extendTables<GovernanceTables>();
