/**
 * The agent's `acceptance` folder for one person (packages/agent-runtime/src/tools/acceptance): `get_acceptance`,
 * `mark_passing` and `propose_acceptance_change` over ./service.ts, in the session's own tree (its lane's worktree,
 * else the project's folder), as the session's person: the tools refuse where the panel would refuse them.
 *
 * The hook: `createAcceptanceToolSet(acceptanceToolAccess(services, principal))` among the server's tool sets
 * (../tools/index.ts › serverToolSets), so a Claude Code run of the session is lent it too.
 */
import type { AcceptanceAccess } from '@cuckcode/agent-runtime/tools';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { acceptanceContext } from './host.ts';
import { acceptanceListing, markPassing, propose } from './service.ts';

const refusal = (error: unknown): string =>
  error instanceof Error ? error.message : 'the acceptance list could not be reached';

/** The access, or null when the acceptance module does not run in this build. */
export function acceptanceToolAccess(services: AppServices, principal: Principal): AcceptanceAccess | null {
  if (!moduleRuns(services, 'acceptance')) return null;
  return {
    async list({ sessionId, projectId }) {
      const { ctx } = await acceptanceContext(services, principal, projectId, 'read', sessionId);
      return acceptanceListing(ctx);
    },
    async markPassing({ sessionId, projectId, itemId }, signal) {
      try {
        const { ctx } = await acceptanceContext(services, principal, projectId, 'work', sessionId);
        return await markPassing(ctx, itemId, sessionId, signal);
      } catch (error) {
        return { ok: false, reason: refusal(error) };
      }
    },
    async propose({ sessionId, projectId, change, reason }) {
      try {
        const { ctx } = await acceptanceContext(services, principal, projectId, 'work', sessionId);
        return await propose(ctx, change, reason, sessionId);
      } catch (error) {
        return { ok: false, reason: refusal(error) };
      }
    },
  };
}
