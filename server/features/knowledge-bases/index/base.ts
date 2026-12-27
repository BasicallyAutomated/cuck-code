/**
 * A code project's index base (docs/architecture/knowledge-index.md › What is indexed): one `knowledge_bases` row per
 * project with a `knowledge_index_state` row naming the project. A transferred project reuses the "`<name> (code)`"
 * base its transfer made (claude_transfer_knowledge); any other gets "`<name> (project index)`". The base is LINKED to
 * its project (`knowledge_base_projects`), so the project's sessions always search it (the transfer used to make
 * the base and never link it: a session there was told no base was linked).
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../../core/db/database.ts';
import type { AppServices } from '../../../core/module.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../auth/local.ts';
import { knowledgeDb } from '../repo.ts';
import { forgetResident } from '../search/resident.ts';
import { clearBaseWords } from './write.ts';

export interface ProjectRef {
  readonly id: string;
  readonly name: string;
  readonly orgId: string | null;
  readonly ownerId: string | null;
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
type TransferTables = {
  claude_transfer_knowledge: { project_id: string; knowledge_base_id: string };
};

/** The transfer's base for the project, if it made one and it still exists (null without the transfer module). */
async function transferredBase(db: Kysely<CoreTables>, projectId: string): Promise<string | null> {
  try {
    const row = await db
      .$extendTables<TransferTables>()
      .selectFrom('claude_transfer_knowledge')
      .select('knowledge_base_id')
      .where('project_id', '=', projectId)
      .executeTakeFirst();
    if (row === undefined) return null;
    const live = await knowledgeDb(db)
      .selectFrom('knowledge_bases')
      .select('id')
      .where('id', '=', row.knowledge_base_id)
      .executeTakeFirst();
    return live?.id ?? null;
  } catch {
    return null;
  }
}

/** The project's index base id, made (and linked, and given its state row) when it has none. Idempotent. */
export async function ensureProjectBase(
  services: AppServices,
  project: ProjectRef,
  options: { readonly name?: string } = {},
): Promise<string> {
  const kdb = knowledgeDb(services.db);
  const existing = await kdb
    .selectFrom('knowledge_index_state')
    .select('knowledge_base_id')
    .where('project_id', '=', project.id)
    .executeTakeFirst();
  if (existing !== undefined) {
    await linkBase(services.db, existing.knowledge_base_id, project);
    return existing.knowledge_base_id;
  }
  const orgId = project.orgId ?? LOCAL_ORG_ID;
  const now = services.now();
  const reused = await transferredBase(services.db, project.id);
  const baseId = reused ?? randomUUID();
  await services.db.transaction().execute(async (tx) => {
    const db = knowledgeDb(tx);
    if (reused === null) {
      await db
        .insertInto('knowledge_bases')
        .values({
          id: baseId,
          org_id: orgId,
          owner_id: project.ownerId ?? LOCAL_USER_ID,
          name: (options.name ?? `${project.name} (project index)`).slice(0, 120),
          description: 'Every tracked file of the project, indexed by words, meaning and symbol.',
          created_at: now,
          updated_at: now,
        })
        .execute();
    }
    await db
      .insertInto('knowledge_index_state')
      .values({
        knowledge_base_id: baseId,
        org_id: orgId,
        project_id: project.id,
        root_kind: 'git',
        status: 'queued',
        index_version: 0,
        head_commit: null,
        dirty_hash: null,
        files_total: 0,
        files_indexed: 0,
        files_pending: 0,
        files_skipped: 0,
        chunks_total: 0,
        chunks_embeddable: 0,
        chunks_embedded: 0,
        symbols_total: 0,
        edges_total: 0,
        embed_model: null,
        embed_dims: null,
        vectors_off_reason: null,
        embed_estimate_usd: null,
        embed_approved_usd: null,
        embed_estimate_tokens: null,
        embed_approved_tokens: null,
        skipped_json: '{}',
        last_error: null,
        started_at: null,
        finished_at: null,
        updated_at: now,
      })
      .onConflict((conflict) => conflict.column('knowledge_base_id').doNothing())
      .execute();
  });
  await linkBase(services.db, baseId, project);
  return baseId;
}

async function linkBase(db: Kysely<CoreTables>, baseId: string, project: ProjectRef): Promise<void> {
  const kdb = knowledgeDb(db);
  const base = await kdb.selectFrom('knowledge_bases').select('org_id').where('id', '=', baseId).executeTakeFirst();
  if (base === undefined) return;
  await kdb
    .insertInto('knowledge_base_projects')
    .values({ knowledge_base_id: baseId, project_id: project.id, org_id: base.org_id, linked_at: new Date() })
    .onConflict((conflict) => conflict.columns(['knowledge_base_id', 'project_id']).doNothing())
    .execute();
}

/** Every code project, as the re-index job reads them (system scope). */
export async function allProjects(db: Kysely<CoreTables>): Promise<ProjectRef[]> {
  const rows = await db
    .$extendTables<{
      code_projects: {
        id: string;
        name: string;
        org_id: string | null;
        owner_id: string | null;
        created_by: string | null;
      };
    }>()
    .selectFrom('code_projects')
    .select(['id', 'name', 'org_id', 'owner_id', 'created_by'])
    .execute();
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    orgId: row.org_id,
    ownerId: row.owner_id ?? row.created_by,
  }));
}

/**
 * A deleted project's index base goes with it (the `releaseProject` hook, ../../code/projects-delete.ts), unless it is
 * also linked to another project; its words go first (the FTS rows are contentless, nothing cascades to them).
 */
export async function releaseProjectBase(services: AppServices, projectId: string): Promise<void> {
  const db = knowledgeDb(services.db);
  const state = await db
    .selectFrom('knowledge_index_state')
    .select('knowledge_base_id')
    .where('project_id', '=', projectId)
    .executeTakeFirst();
  if (state === undefined) return;
  const elsewhere = await db
    .selectFrom('knowledge_base_projects')
    .select('project_id')
    .where('knowledge_base_id', '=', state.knowledge_base_id)
    .where('project_id', '!=', projectId)
    .executeTakeFirst();
  if (elsewhere !== undefined) {
    await db
      .updateTable('knowledge_index_state')
      .set({ project_id: null, root_kind: 'uploads', updated_at: services.now() })
      .where('knowledge_base_id', '=', state.knowledge_base_id)
      .execute();
    return;
  }
  await services.db.transaction().execute(async (tx) => {
    await clearBaseWords(knowledgeDb(tx), state.knowledge_base_id);
    await knowledgeDb(tx).deleteFrom('knowledge_bases').where('id', '=', state.knowledge_base_id).execute();
  });
  forgetResident(state.knowledge_base_id);
}

/** The index base of `projectId`, or null. */
export async function baseOfProject(db: Kysely<CoreTables>, projectId: string): Promise<string | null> {
  const row = await knowledgeDb(db)
    .selectFrom('knowledge_index_state')
    .select('knowledge_base_id')
    .where('project_id', '=', projectId)
    .executeTakeFirst();
  return row?.knowledge_base_id ?? null;
}
