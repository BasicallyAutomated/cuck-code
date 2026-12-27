/**
 * The Embedder's and the Reranker's model (Lab › Models › Chains by job): ONE setting that knowledge and memory both
 * read (docs/architecture/knowledge-index.md › The embedder and the reranker).
 *
 *   - The organisation set the job's chain: its model is the chain's FIRST entry, paid by an account the person can
 *     bill that serves it (`accountKeyForModel`: the same accounts, rules and statuses a chat's call uses), and every
 *     call is governed and ledgered as before (../ai.ts).
 *   - A picked model that cannot run (no account serves it, its vendor no longer lists it) STOPS the job and says why.
 *     It is never swapped for another model: vectors of two embedders are never mixed, and a person who chose a
 *     model is never answered by one they did not choose.
 *   - No chain set: the environment's (MEMORY_EMBEDDINGS_*, KNOWLEDGE_RERANK_*, else a vendor key), as before; the
 *     Lab shows it as the job's default ("Default, from the server's settings").
 */
import { catalogueOf, usableCatalogue, type CatalogueEntry } from '@cuckcode/model-routing';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import type { Actor } from '../accounts/service.ts';
import { accountKeyForModel, type VendorKey } from '../accounts/vendor-key.ts';
import { modelsDb } from '../models/chains.ts';

export type ServiceRole = 'embedder' | 'reranker';

export type PickedService =
  | {
      readonly state: 'ready';
      readonly modelId: string;
      readonly entry: CatalogueEntry;
      readonly key: VendorKey & { readonly keyless: boolean };
    }
  | {
      readonly state: 'no-account' | 'not-listed';
      readonly modelId: string;
      /** Null for a model the catalogue no longer knows. */
      readonly entry: CatalogueEntry | null;
    };

/** The model the organisation picked for the job (its chain's first entry), or null when it set none. */
export async function pickedModelOf(
  db: Kysely<CoreTables>,
  orgId: string | null,
  role: ServiceRole,
): Promise<string | null> {
  if (orgId === null) return null;
  try {
    const row = await modelsDb(db)
      .selectFrom('ai_model_chains')
      .select('entries')
      .where('org_id', '=', orgId)
      .where('role', '=', role)
      .where('feature_key', '=', '')
      .executeTakeFirst();
    const entries = typeof row?.entries === 'string' ? (JSON.parse(row.entries) as unknown) : row?.entries;
    const first = Array.isArray(entries) ? (entries[0] as { readonly modelId?: unknown } | undefined) : undefined;
    return typeof first?.modelId === 'string' && first.modelId !== '' ? first.modelId : null;
  } catch {
    // a server without the models module's table (a test of one module): nothing is picked there
    return null;
  }
}

/**
 * The job's picked model and the account that pays for it; null when the organisation picked none (the environment's
 * applies). `actor` null (work for nobody): no account can be chosen, so the picked model is `no-account`.
 */
export async function pickedService(
  services: AppServices,
  db: Kysely<CoreTables>,
  orgId: string | null,
  actor: Actor | null,
  role: ServiceRole,
  selfHosted: (url: string) => boolean,
): Promise<PickedService | null> {
  const modelId = await pickedModelOf(db, orgId, role);
  if (modelId === null) return null;
  const entry = usableCatalogue().get(modelId);
  if (entry === undefined) return { state: 'not-listed', modelId, entry: catalogueOf().get(modelId) ?? null };
  const key = actor === null ? null : await accountKeyForModel(services, db, actor, modelId, selfHosted);
  return key === null ? { state: 'no-account', modelId, entry } : { state: 'ready', modelId, entry, key };
}
