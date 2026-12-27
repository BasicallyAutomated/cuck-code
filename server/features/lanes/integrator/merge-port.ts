/**
 * The hub's side of `merge_branch` (packages/agent-runtime/src/tools/git/merge.ts; backlog E1-lanes-git-04): the
 * integrator's merge help (./assist.ts) in the tree the session works in (its lane's, else the project folder:
 * ../../acceptance/host.ts › sessionTreeDir), with the project's git runner (its sandbox on a server) and the person's
 * identity, as the session's own shell commits with. Attached by ../session-tools.ts for a session with a project.
 */
import type { MergeToolPort } from '../../../../packages/agent-runtime/src/tools/index.ts';
import type { Principal } from '../../../core/auth/principal.ts';
import { withTenant } from '../../../core/db/tenancy.ts';
import type { AppServices } from '../../../core/module.ts';
import { sessionTreeDir } from '../../acceptance/host.ts';
import { openForCode } from '../../code/workspace.ts';
import { gitRunnerOf } from '../tool-ports.ts';
import { assistMerge } from './assist.ts';

export function sessionMergePort(services: AppServices, principal: Principal, projectId: string): MergeToolPort {
  const tenant = { userId: principal.userId, orgId: principal.org?.id ?? null };
  return {
    async merge(sessionId, request) {
      const project = await withTenant(services.db, tenant, (db) =>
        openForCode(db, services, principal, projectId, 'work'),
      );
      const result = await assistMerge(await gitRunnerOf(services, project), {
        ...request,
        dir: await sessionTreeDir(services, project, sessionId),
        identity: { name: principal.displayName || principal.email, email: principal.email },
      });
      if (result.outcome === 'refused') return { ok: false, reason: result.message };
      return { ok: true, value: { ...result, outcome: result.outcome } };
    },
  };
}
