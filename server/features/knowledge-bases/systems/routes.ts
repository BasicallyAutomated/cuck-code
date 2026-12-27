/**
 * The systems catalogue's endpoints (src/api/contract/knowledge-index.ts › listKnowledgeSystems …
 * detectKnowledgeSystems), served by ../../knowledge-systems/module.ts. Every one is signed in and needs the project
 * to be one the caller can see (a project they cannot see is `not_found`); every change needs the right to work on
 * it (`canManage`). A project with no index yet lists no systems (nothing to tag), and a change answers
 * `conflict` saying so.
 *
 * A change to the catalogue (a rule, a rename, a merge, a status, a deletion) queues a re-tag of the whole base with
 * every FTS row rewritten (../systems-hook.ts › enqueueTagSystems, `full`: the one tag job, one run per base at a
 * time): it takes seconds and no network, and the answer already holds the new catalogue.
 *
 * Off (`CAPABILITIES.knowledge.systems` or `codeIndex` false): every endpoint answers `unavailable`.
 */
import type { Kysely } from 'kysely';
import {
  detectKnowledgeSystemsResultSchema,
  knowledgeItemSystemsQuerySchema,
  knowledgeItemSystemsSchema,
  knowledgeSystemInputSchema,
  knowledgeSystemListSchema,
  knowledgeSystemSchema,
  mergeKnowledgeSystemsRequestSchema,
  setKnowledgeItemSystemsRequestSchema,
  setKnowledgeSystemStatusRequestSchema,
} from '../../../../src/api/worker/http/knowledge-index.ts';
import { deletedRecordSchema } from '../../../../src/api/worker/http/agents.ts';
import type { Principal } from '../../../core/auth/principal.ts';
import type { CoreTables } from '../../../core/db/database.ts';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { conflict, HttpError } from '../../../core/errors.ts';
import { signedIn, type Routes } from '../../../core/http/routes.ts';
import type { AppServices } from '../../../core/module.ts';
import { openForCode } from '../../code/workspace.ts';
import { knowledgeDb } from '../repo.ts';
import { enqueueTagSystems } from '../systems-hook.ts';
import {
  deleteSystem,
  itemSystemsOf,
  mergeSystems,
  saveSystem,
  setItemSystems,
  setSystemStatus,
  systemsOf,
  type IndexBase,
} from './catalogue.ts';
import { detectInto, folderSources } from './jobs.ts';

function requireSystems(): void {
  if (!CAPABILITIES.knowledge.codeIndex || !CAPABILITIES.knowledge.systems)
    throw new HttpError('unavailable', "A project's systems are switched off in this build.");
}

/** A project's index base (`knowledge_index_state.project_id`), or null before it has one. */
export async function indexBaseOfProject(db: Kysely<CoreTables>, projectId: string): Promise<IndexBase | null> {
  const row = await knowledgeDb(db)
    .selectFrom('knowledge_index_state')
    .select(['knowledge_base_id', 'org_id'])
    .where('project_id', '=', projectId)
    .executeTakeFirst();
  return row === undefined ? null : { id: row.knowledge_base_id, orgId: row.org_id };
}

async function canWork(db: Kysely<CoreTables>, services: AppServices, principal: Principal, projectId: string) {
  return openForCode(db, services, principal, projectId, 'work').then(
    () => true,
    () => false,
  );
}

/** The project (visible, or `not_found`), its index base (or `conflict`), and for a change the right to work. */
async function baseFor(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  need: 'read' | 'work',
): Promise<{ readonly base: IndexBase; readonly dir: string }> {
  requireSystems();
  const project = await openForCode(db, services, principal, projectId, need);
  const base = await indexBaseOfProject(db, project.id);
  if (base === null) throw conflict('This project is not indexed yet: its systems appear once the index has run.');
  return { base, dir: project.dir };
}

async function retag(db: Kysely<CoreTables>, baseId: string): Promise<void> {
  await enqueueTagSystems(db, baseId, { full: true });
}

export function registerSystemRoutes(routes: Routes, services: AppServices): void {
  routes.add('listKnowledgeSystems', { response: knowledgeSystemListSchema }, async ({ path, ctx }) => {
    requireSystems();
    const principal = signedIn(ctx);
    const project = await openForCode(ctx.db, services, principal, path.projectId, 'read');
    const base = await indexBaseOfProject(ctx.db, project.id);
    return {
      projectId: project.id,
      systems: base === null ? [] : await systemsOf(knowledgeDb(ctx.db), base.id),
      canManage: await canWork(ctx.db, services, principal, project.id),
    };
  });

  routes.add(
    'saveKnowledgeSystem',
    { body: knowledgeSystemInputSchema, response: knowledgeSystemSchema },
    async ({ path, body, ctx }) => {
      const { base } = await baseFor(ctx.db, services, signedIn(ctx), path.projectId, 'work');
      const system = await saveSystem(knowledgeDb(ctx.db), base, path.systemId, body, services.now());
      await retag(ctx.db, base.id);
      return system;
    },
  );

  routes.add(
    'setKnowledgeSystemStatus',
    { body: setKnowledgeSystemStatusRequestSchema, response: knowledgeSystemSchema },
    async ({ path, body, ctx }) => {
      const { base } = await baseFor(ctx.db, services, signedIn(ctx), path.projectId, 'work');
      const system = await setSystemStatus(knowledgeDb(ctx.db), base.id, path.systemId, body.status, services.now());
      await retag(ctx.db, base.id);
      return system;
    },
  );

  routes.add(
    'mergeKnowledgeSystems',
    { body: mergeKnowledgeSystemsRequestSchema, response: knowledgeSystemSchema },
    async ({ path, body, ctx }) => {
      const { base } = await baseFor(ctx.db, services, signedIn(ctx), path.projectId, 'work');
      const system = await mergeSystems(knowledgeDb(ctx.db), base.id, body.into, body.from, services.now());
      await retag(ctx.db, base.id);
      return system;
    },
  );

  routes.add('deleteKnowledgeSystem', { response: deletedRecordSchema }, async ({ path, ctx }) => {
    const { base } = await baseFor(ctx.db, services, signedIn(ctx), path.projectId, 'work');
    const deleted = await deleteSystem(knowledgeDb(ctx.db), base.id, path.systemId);
    await retag(ctx.db, base.id);
    return deleted;
  });

  routes.add(
    'getKnowledgeItemSystems',
    { query: knowledgeItemSystemsQuerySchema, response: knowledgeItemSystemsSchema },
    async ({ path, query, ctx }) => {
      const { base } = await baseFor(ctx.db, services, signedIn(ctx), path.projectId, 'read');
      return itemSystemsOf(knowledgeDb(ctx.db), base.id, query.path);
    },
  );

  routes.add(
    'setKnowledgeItemSystems',
    { body: setKnowledgeItemSystemsRequestSchema, response: knowledgeItemSystemsSchema },
    async ({ path, body, ctx }) => {
      const { base } = await baseFor(ctx.db, services, signedIn(ctx), path.projectId, 'work');
      return setItemSystems(knowledgeDb(ctx.db), base.id, body.path, body.add, body.remove);
    },
  );

  routes.add('detectKnowledgeSystems', { response: detectKnowledgeSystemsResultSchema }, async ({ path, ctx }) => {
    const { base, dir } = await baseFor(ctx.db, services, signedIn(ctx), path.projectId, 'work');
    const db = knowledgeDb(ctx.db);
    const added = await detectInto(db, ctx.db, base, path.projectId, folderSources(dir), services.now());
    await retag(ctx.db, base.id);
    return { added, systems: await systemsOf(db, base.id) };
  });
}
