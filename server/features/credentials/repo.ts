/** The credentials tables (./migrations/0001_credentials.sql). `sealed` is read only by ./service.ts › `openValues`. */
import type { ColumnType, Generated, Kysely } from 'kysely';
import type {
  CredentialFieldView,
  CredentialTool,
  CredentialType,
  CredentialUseEntry,
} from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';

type Json<T> = ColumnType<T, string, string>;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type CredentialTables = {
  credentials: {
    id: Generated<string>;
    user_id: string;
    name: string;
    type: CredentialType;
    description: Generated<string>;
    source: Generated<'app' | 'hub'>;
    hub_credential_id: string | null;
    /** The link of the hub that shared it (a `hub` credential; migration 0003), else null. */
    hub_link_id: Generated<string | null>;
    sealed: string | null;
    fields: Json<readonly CredentialFieldView[]>;
    fingerprint: string | null;
    project_ids: Json<readonly string[] | null>;
    tools: Json<readonly CredentialTool[]>;
    hosts: Json<readonly string[]>;
    trusted: ColumnType<boolean, boolean, boolean>;
    fill_anywhere: ColumnType<boolean, boolean, boolean>;
    created_at: Date;
    updated_at: Date;
    last_used_at: Date | null;
  };
  credential_uses: {
    id: Generated<string>;
    credential_id: string;
    user_id: string;
    session_id: string | null;
    project_id: string | null;
    tool: CredentialTool;
    host: string | null;
    outcome: CredentialUseEntry['outcome'];
    detail: Generated<string>;
    at: Date;
  };
};

export type CredentialsDb = Kysely<CoreTables & CredentialTables>;
export const credentialsDb = (db: Kysely<CoreTables>): CredentialsDb => db.$extendTables<CredentialTables>();
