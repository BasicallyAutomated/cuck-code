/**
 * Best-of-N's budget from the project's check budget (A2b.16): what one run may spend and how many attempts it holds
 * follow the project's resolved preset (server/features/check-budget › `resolvedFor`, read in the caller's tenant
 * transaction). Balanced, the default, keeps `DEFAULT_BEST_OF_N_BUDGET`; Full allows more; Conservative two attempts
 * and a small cap. A Best-of-N run is a parallel round of extra agents, so it is the check budget's to bound.
 */
import type { CheckPreset } from '@cuckcode/agent-runtime/checks';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { resolvedFor } from '../check-budget/levels.ts';
import { DEFAULT_BEST_OF_N_BUDGET, type BestOfNBudget, type CheckBudgetPort } from './types.ts';
import type { BestOfNScope } from './store-db.ts';

export const BEST_OF_N_BUDGETS: Readonly<Record<CheckPreset, BestOfNBudget>> = {
  full: { capUsd: 25, maxAttempts: 3 },
  balanced: DEFAULT_BEST_OF_N_BUDGET,
  conservative: { capUsd: 2, maxAttempts: 2 },
};

/** The check-budget host's answer for a project: its preset (project level; a run is no session's own). */
export function checkBudgetBestOfN(services: Pick<AppServices, 'db'>, scope: BestOfNScope): CheckBudgetPort {
  return {
    forProject: (projectId) =>
      withTenant(services.db, scope, async (db) => {
        const resolved = await resolvedFor(db, { orgId: scope.orgId, projectId, sessionId: null, workflowId: null });
        return BEST_OF_N_BUDGETS[resolved.preset];
      }),
  };
}
