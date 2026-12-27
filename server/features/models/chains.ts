/** An organisation's own role chains (ai_model_chains), read as routing `Chain`s; no row means the shipped default. */
import type { Chain, ChainEntry, Role } from '@cuckcode/model-routing';
import type { Generated, Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type ModelsTables = {
  ai_model_chains: {
    org_id: string;
    role: Role;
    feature_key: Generated<string>;
    entries: unknown;
    updated_at: Date;
  };
};

export const modelsDb = (db: Kysely<CoreTables>) => db.$extendTables<ModelsTables>();

export async function loadChains(db: Kysely<CoreTables>): Promise<Chain[]> {
  const rows = await modelsDb(db).selectFrom('ai_model_chains').selectAll().execute();
  return rows.map((row) => ({
    role: row.role,
    featureKey: row.feature_key === '' ? null : row.feature_key,
    entries: row.entries as readonly ChainEntry[],
  }));
}
