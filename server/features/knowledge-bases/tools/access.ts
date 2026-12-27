/**
 * What the system-aware knowledge tools read through (design § 9.1): the host's answer for the session's person.
 *
 *  - The person must be in an organisation (bases are an organisation's) and must see the project; otherwise the
 *    tool is `withheld` or `refused`, never answered from someone else's project.
 *  - The project's own index base is read (linked or not); a project with no index yet is a GAP in words, with how
 *    many files are still pending, never an empty list.
 *  - A session focused on an area defaults a search to that area's system (`focusSystemIds`); `scope: 'project'`
 *    lifts it.
 *
 * Reads run inside the person's tenant transaction and write nothing.
 */
import type { Principal } from '../../../core/auth/principal.ts';
import { withTenant } from '../../../core/db/tenancy.ts';
import type { AppServices } from '../../../core/module.ts';
import { projectsDb } from '../../code/projects-repo.ts';
import { visibleProjects } from '../../code/projects-service.ts';
import { knowledgeDb, type KnowledgeDb } from '../repo.ts';

export interface IndexContext {
  readonly db: KnowledgeDb;
  readonly baseId: string;
  readonly orgId: string;
  /** The session's area as a system (null: no focus, or the area is no system yet). */
  readonly focus: { readonly systemId: string; readonly key: string } | null;
}

export type ToolAnswer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: 'withheld' | 'gap' | 'refused'; readonly message: string };

/** Runs `read` over the session's project index, or answers why it cannot. */
export type KnowledgeIndexAccess = <T>(
  request: { readonly projectId: string; readonly sessionId: string | null },
  read: (context: IndexContext) => Promise<T>,
) => Promise<ToolAnswer<T>>;

export function knowledgeIndexAccess(services: AppServices, principal: Principal): KnowledgeIndexAccess {
  return async (request, read) => {
    const org = principal.org;
    if (org === null)
      return {
        ok: false,
        reason: 'withheld',
        message: 'a project index belongs to an organisation; this session has none',
      };
    return withTenant(services.db, { userId: principal.userId, orgId: org.id }, async (trx) => {
      const project = await visibleProjects(projectsDb(trx), principal)
        .where('p.id', '=', request.projectId)
        .executeTakeFirst();
      if (project === undefined)
        return { ok: false, reason: 'refused', message: 'this project is not one you can see' } as const;
      const db = knowledgeDb(trx);
      const state = await db
        .selectFrom('knowledge_index_state')
        .select(['knowledge_base_id', 'org_id', 'files_pending', 'status'])
        .where('project_id', '=', request.projectId)
        .where('org_id', '=', org.id)
        .executeTakeFirst();
      if (state === undefined)
        return {
          ok: false,
          reason: 'gap',
          message:
            'this project is not indexed yet (indexing is queued when the project is opened): that says nothing ' +
            'about whether what you look for exists; read the files directly meanwhile',
        } as const;
      const symbols = await db
        .selectFrom('knowledge_symbols')
        .select('id')
        .where('knowledge_base_id', '=', state.knowledge_base_id)
        .limit(1)
        .executeTakeFirst();
      if (symbols === undefined && state.files_pending > 0)
        return {
          ok: false,
          reason: 'gap',
          message: `this project's index is still being built (${String(state.files_pending)} files pending): try again shortly, or read the files directly`,
        } as const;
      let focus: IndexContext['focus'] = null;
      if (request.sessionId !== null) {
        const session = await trx
          .$extendTables<{ agent_sessions: { id: string; area_id: string | null } }>()
          .selectFrom('agent_sessions')
          .select('area_id')
          .where('id', '=', request.sessionId)
          .executeTakeFirst();
        if (session?.area_id != null) {
          const system = await db
            .selectFrom('knowledge_systems')
            .select(['id', 'key'])
            .where('knowledge_base_id', '=', state.knowledge_base_id)
            .where('area_id', '=', session.area_id)
            .where('status', '!=', 'ignored')
            .executeTakeFirst();
          if (system !== undefined) focus = { systemId: system.id, key: system.key };
        }
      }
      return {
        ok: true,
        value: await read({ db, baseId: state.knowledge_base_id, orgId: state.org_id, focus }),
      } as const;
    });
  };
}
