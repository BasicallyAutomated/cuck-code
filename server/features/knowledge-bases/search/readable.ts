/**
 * Which knowledge bases a person's work may read, and send onward (docs/architecture/knowledge-index.md › Search).
 * A base holding a project's index (`knowledge_index_state.project_id`) answers to that PROJECT:
 *
 *  - `hiddenIndexBases`: the bases among `baseIds` whose project the person cannot see. They are left out of every
 *    list and search, never shown locked (an org-listed index base would otherwise publish a hidden project's
 *    source).
 *  - `aiVendorWithheld`: the bases whose project blocks an AI vendor of its own (a project-scope block). A chat's
 *    model is chosen per reply by its chain, after its context is built, so passages from such a base cannot be
 *    proven to stay off that vendor: they are withheld from the chat, with the reason. An organisation's blocks apply
 *    to the chat itself, so they withhold nothing here.
 *  - `vendorRefusalsByBase`: for a vendor known in advance (the reranker's), each base whose project refuses it.
 *
 * Reads on the handle given (a person's tenant transaction, or the system handle).
 */
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../../core/db/database.ts';
import type { Principal } from '../../../core/auth/principal.ts';
import { isUuid } from '../../../core/ids.ts';
import { projectsDb } from '../../code/projects-repo.ts';
import { visibleProjects } from '../../code/projects-service.ts';
import { loadBlocks, vendorRefusal } from '../../governance/index.ts';
import type { KnowledgeTables } from '../repo.ts';

/** The project of each index base among `baseIds` (uploads-only bases are absent). */
export async function projectsOfBases(
  db: Kysely<CoreTables>,
  orgId: string,
  baseIds: readonly string[],
): Promise<Map<string, string>> {
  const ids = [...new Set(baseIds.filter(isUuid))];
  if (ids.length === 0) return new Map();
  const rows = await db
    .$extendTables<KnowledgeTables>()
    .selectFrom('knowledge_index_state')
    .select(['knowledge_base_id', 'project_id'])
    .where('knowledge_base_id', 'in', ids)
    .where('org_id', '=', orgId)
    .where('project_id', 'is not', null)
    .execute();
  return new Map(rows.flatMap((row) => (row.project_id === null ? [] : [[row.knowledge_base_id, row.project_id]])));
}

/** The bases among `baseIds` whose project `principal` cannot see. */
export async function hiddenIndexBases(
  db: Kysely<CoreTables>,
  principal: Principal,
  orgId: string,
  baseIds: readonly string[],
): Promise<Set<string>> {
  const projects = await projectsOfBases(db, orgId, baseIds);
  if (projects.size === 0) return new Set();
  const visible = new Set(
    (
      await visibleProjects(projectsDb(db), principal)
        .where('p.id', 'in', [...new Set(projects.values())])
        .select('p.id')
        .execute()
    ).map((row) => row.id),
  );
  return new Set([...projects].flatMap(([baseId, projectId]) => (visible.has(projectId) ? [] : [baseId])));
}

/** The bases among `baseIds` whose project blocks an AI vendor of its own, with the sentence said for each. */
export async function aiVendorWithheld(
  db: Kysely<CoreTables>,
  orgId: string,
  baseIds: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const [baseId, projectId] of await projectsOfBases(db, orgId, baseIds)) {
    const own = (await loadBlocks(db, { orgId, projectId })).filter(
      (block) => block.scope === 'project' && block.kind === 'ai-vendor',
    );
    if (own.length > 0) {
      out.set(
        baseId,
        `its project keeps its information from ${own.map((block) => block.value).join(', ')}, and this chat's ` +
          'model is chosen after its context is built',
      );
    }
  }
  return out;
}

/** For `vendor`, each base among `baseIds` whose project (or the AI policy) refuses it, with the refusal. */
export async function vendorRefusalsByBase(
  db: Kysely<CoreTables>,
  orgId: string,
  baseIds: readonly string[],
  vendor: string,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const [baseId, projectId] of await projectsOfBases(db, orgId, baseIds)) {
    const refusal = await vendorRefusal(db, { orgId, projectId }, vendor);
    if (refusal !== null) out.set(baseId, refusal);
  }
  return out;
}
