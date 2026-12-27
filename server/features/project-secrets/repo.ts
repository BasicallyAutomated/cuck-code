/** The secret store's table (./migrations/0001_project_secrets.sql) and the handle the service queries it through. */
import type { Generated, Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { CodeProjectTables } from '../code/projects-repo.ts';

export type SecretScope = 'project' | 'org';
export type SecretSource = 'manual' | 'import';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type ProjectSecretTables = {
  project_secrets: {
    id: Generated<string>;
    scope: SecretScope;
    project_id: string | null;
    org_id: string | null;
    name: string;
    description: Generated<string>;
    sealed: string;
    source: Generated<SecretSource>;
    created_by: string | null;
    updated_by: string | null;
    created_at: Date;
    updated_at: Date;
    last_used_at: Date | null;
  };
};

export type SecretsDb = Kysely<CoreTables & CodeProjectTables & ProjectSecretTables>;
export const secretsDb = (db: Kysely<CoreTables>): SecretsDb =>
  db.$extendTables<CodeProjectTables & ProjectSecretTables>();
