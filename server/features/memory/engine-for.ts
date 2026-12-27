/**
 * The memory engine with its embedder resolved: the ONE setting knowledge uses (../knowledge-bases/ai.ts): the
 * Embedder job's picked model (Lab › Models), paid by an account that serves it, else the environment's
 * (MEMORY_EMBEDDINGS_*, else a vendor key). Every call is governed and ledgered (`knowledge.embed`). A picked model
 * that cannot run gives no embedder: memory answers by words, and never by another embedder's vectors.
 */
import type { Kysely } from 'kysely';
import type { EngineDeps } from '@cuckcode/memory';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { knowledgeAI } from '../knowledge-bases/ai.ts';
import { engineWith, type MemoryServerOptions } from './engine.ts';

export async function engineFor(
  db: Kysely<CoreTables>,
  orgId: string,
  services: AppServices,
  options: MemoryServerOptions,
  traceparent: string | null = null,
  /** The person the work is for (the ledger names them); null: the organisation's one person in local mode. */
  userId: string | null = null,
): Promise<EngineDeps> {
  const embedder =
    options.embedder !== undefined
      ? options.embedder
      : (await knowledgeAI(services, { orgId, projectId: null, userId, db }, { only: 'embedder' })).embedder;
  return engineWith(db, orgId, services, options, embedder, traceparent);
}
