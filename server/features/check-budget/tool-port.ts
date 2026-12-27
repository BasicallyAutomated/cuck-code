/**
 * The agent's `checks` folder for one person (packages/agent-runtime/src/checks/tool.ts): `get_check_budget` reads the
 * same budget the Checks panel shows, in the person's own tenant transaction, so the agent sees what the person sees.
 *
 * The hook (the sessions wiring, another lane's): `attachHostExtension(ports, CHECK_BUDGET, checkBudgetToolPort(
 * services, principal))` beside the progress extension, and `checks` in the session's tool folders.
 */
import type { CheckBudgetToolPort, CheckBudgetToolView } from '@cuckcode/agent-runtime/checks';
import type { CheckBudgetView, CheckPlanView } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { listPlans } from './plans.ts';
import { budgetView } from './view.ts';

/** The budget as the model reads it: kinds, values and figures, none of the page's ids. */
export function toolView(view: CheckBudgetView, plans: readonly CheckPlanView[]): CheckBudgetToolView {
  return {
    preset: view.preset,
    presetFrom: view.presetFrom,
    switches: view.switches.map(({ kind, value, from }) => ({ kind, value, from })),
    spend: view.spend.map(({ kind, calls, costUsd, unpriced, runs, caught }) => ({
      kind,
      calls,
      costUsd,
      unpriced,
      runs,
      caught,
    })),
    suggestions: view.suggestions,
    plans: plans.map(({ taskId, summary }) => ({ taskId, summary })),
    windowDays: view.windowDays,
  };
}

export function checkBudgetToolPort(services: AppServices, principal: Principal): CheckBudgetToolPort {
  return {
    view: (projectId, sessionId) => {
      const orgId = principal.org?.id ?? null;
      if (orgId === null) return Promise.reject(new Error('The check budget needs an organisation.'));
      return withTenant(services.db, { userId: principal.userId, orgId }, async (db) => {
        const project = await openForCode(db, services, principal, projectId, 'read');
        const keys = { orgId, projectId: project.id, sessionId, workflowId: null };
        const view = await budgetView(db, keys, false, services.now());
        return toolView(view, await listPlans(db, orgId, project.id, sessionId));
      });
    },
  };
}
