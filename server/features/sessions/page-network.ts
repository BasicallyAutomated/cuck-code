/**
 * Where a session's browser reaches the internet and keeps its session socket (2026-11-29, the browser tools):
 * `PageNetworkPort` of `browser_*` and `screenshot_page`, from this machine's egress proxy for the project
 * (../sandbox-egress/local-proxy.ts).
 *
 *  - A session whose tools run on THIS machine (its local sandbox, or Free): the project's proxy socket, and the run
 *    folder of its session tree (the top session's: a subagent works in its parent's sandbox, whose host bound that
 *    folder in, ./hosting.ts › localProjectHost).
 *  - A session placed on a worker's lease or a paired machine: none (this machine's socket is not there); its browser
 *    loads nothing but loopback, and keeps its socket in the project's app folder.
 */
import type { Kysely } from 'kysely';
import type { PageNetwork, PageNetworkPort } from '@cuckcode/agent-runtime/tools';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { machinesOf } from '../machines/module.ts';
import { localEgressOf } from '../sandbox-egress/local-proxy.ts';
import { sessionsDb } from './store.ts';

const NONE: PageNetwork = { egressSocket: null, runDir: null };
const MAX_DEPTH = 16;

/** The top session of `sessionId`'s tree (itself when it has no parent), and where its tools run. */
export async function sessionTreeOf(
  db: Kysely<CoreTables>,
  sessionId: string,
): Promise<{ readonly rootId: string; readonly placed: boolean }> {
  let id = sessionId;
  let placed = false;
  for (let depth = 0; depth < MAX_DEPTH; depth += 1) {
    const row = await sessionsDb(db)
      .selectFrom('agent_sessions')
      .select(['parent_id', 'runs_on'])
      .where('id', '=', id)
      .executeTakeFirst();
    if (row === undefined) break;
    if (row.runs_on !== null) placed = true;
    if (row.parent_id === null) break;
    id = row.parent_id;
  }
  return { rootId: id, placed };
}

export function pageNetworkFor(services: AppServices, principal: Principal): PageNetworkPort | undefined {
  const egress = localEgressOf(services);
  if (egress === null) return undefined;
  const tenant = { userId: principal.userId, orgId: principal.org?.id ?? null };
  return {
    async forSession(session) {
      if (machinesOf(services)?.hostOfSession(session.id, principal.userId) !== undefined) return NONE;
      const tree = await withTenant(services.db, tenant, (db) => sessionTreeOf(db, session.id)).catch(() => null);
      if (tree === null || tree.placed) return NONE;
      const project = await withTenant(services.db, tenant, (db) =>
        openForCode(db, services, principal, session.projectId, 'read'),
      ).catch(() => null);
      if (project === null) return NONE;
      const place = await egress.ensure(project);
      return { egressSocket: place.socket, runDir: await egress.sessionDir(tree.rootId) };
    },
  };
}
