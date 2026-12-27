/**
 * `get_routing_stats` (A4b.10): learned routing for an agent to read — each ladder entry's success rate per task
 * kind, where the next task of each kind starts, and the models an evaluation holds back. A read, in the `evaluations`
 * folder, for a host to pass as an extra tool set (`createEvaluationsToolSet(routingStatsAccess(services, principal))`
 * in the session's `extraToolSets`).
 *
 * Gating: the session's person must be in an organisation (the rates are the organisation's), and the cost of the
 * tasks is shown only to someone who manages it (`org.manage`), as on Lab › Models. A kind with no tasks is a GAP in
 * the answer, never a 0%: the tool says so in words.
 */
import * as z from 'zod';
import { defineTool, defineToolSet, type ToolSet } from '../../../packages/agent-runtime/src/tools/types.ts';
import type { RoutingStats } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { routingStats } from './stats.ts';

export const GET_ROUTING_STATS = 'get_routing_stats';

const input = z.object({
  task_kind: z
    .string()
    .min(1)
    .max(40)
    .optional()
    .describe('One task kind (feature, explore, tests, verify, mechanical…); absent: every kind with outcomes.'),
});

export type RoutingStatsAnswer =
  | { readonly ok: true; readonly stats: RoutingStats }
  | { readonly ok: false; readonly reason: 'withheld' | 'gap'; readonly message: string };

/** What the tool reads through: the host's answer for the session's person. */
export type RoutingStatsAccess = (taskKind: string | undefined) => Promise<RoutingStatsAnswer>;

export function routingStatsAccess(services: AppServices, principal: Principal): RoutingStatsAccess {
  return async (taskKind) => {
    const org = principal.org;
    if (org === null)
      return {
        ok: false,
        reason: 'withheld',
        message: 'learned routing belongs to an organisation; this session has none',
      };
    const stats = await withTenant(services.db, { userId: principal.userId, orgId: org.id }, (db) =>
      routingStats(db, principal, taskKind === undefined ? {} : { taskKind }),
    );
    return { ok: true, stats };
  };
}

export function createEvaluationsToolSet(access: RoutingStatsAccess): ToolSet {
  return defineToolSet('evaluations', () => [
    defineTool<typeof input, RoutingStats>({
      name: GET_ROUTING_STATS,
      description:
        'Learned routing for this organisation: for each ladder entry (model + effort), how many tasks of each kind ' +
        'it ran and how many succeeded (a verifier passed or a person accepted it; an undo or a failed verifier counts ' +
        'as a failure), where the next task of each kind starts, and which models an evaluation holds back until a ' +
        'person accepts them. A kind with no tasks has no rate: that is "no evidence", never "0%". Cost is shown only ' +
        'to organisation managers. Reading changes nothing.',
      input,
      inputJsonSchema: z.toJSONSchema(input),
      readOnly: true,
      effect: 'execute',
      tier: 1,
      target: (args) => args.task_kind ?? 'every task kind',
      async execute(_context, args) {
        const answer = await access(args.task_kind);
        if (!answer.ok) return { ok: false, reason: answer.reason, message: answer.message };
        if (args.task_kind !== undefined && answer.stats.cells.length === 0)
          return {
            ok: false,
            reason: 'gap',
            message: `no ${args.task_kind} task has an outcome yet: there is no rate for it (not 0%)`,
          };
        return { ok: true, value: answer.stats };
      },
    }),
  ]);
}
