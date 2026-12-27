/**
 * The check budget module (A2b.16): every extra AI check is a switch with its measured cost, over HTTP from
 * src/api/contract/check-budget.ts.
 *
 *   GET  /v1/code/projects/:projectId/check-budget                    switches, levels, spend per kind, suggestions
 *   PUT  /v1/code/projects/:projectId/check-budget/levels             a project's, session's or workflow's level (work)
 *   POST /v1/code/projects/:projectId/check-budget/suggestions/:kind  accept or dismiss a switch-off suggestion (work)
 *   GET  /v1/code/projects/:projectId/check-budget/plans              a session's task plans (the crew card's why)
 *
 *   ./levels.ts  the levels and their resolution     ./plans.ts  plans and check runs     ./view.ts  the page
 *   ./host.ts    what a session host wires: the planner, the plan lookup the decorated check ports read, the sink
 *
 * The checks themselves are untouched: a host decorates their ports (packages/agent-runtime/src/checks/ports.ts).
 * Removing it: delete this folder and its line in server/features/index.ts. docs/architecture/check-budget.md.
 */
import { isCheckKind } from '@cuckcode/agent-runtime/checks';
import type { Kysely } from 'kysely';
import {
  checkBudgetQuerySchema,
  checkBudgetViewSchema,
  checkPlanListSchema,
  checkPlansQuerySchema,
  decideCheckSuggestionRequestSchema,
  setCheckBudgetLevelRequestSchema,
} from '../../../src/api/worker/http/check-budget.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { HttpError, notFound, validation } from '../../core/errors.ts';
import { signedIn } from '../../core/http/routes.ts';
import { orphanedProjectIds, removeProjectRows, removedAnswer, type ProjectTable } from '../code/project-rows.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { writeLevel, type LevelKeys } from './levels.ts';
import { listPlans } from './plans.ts';
import { budgetView, decideSuggestion } from './view.ts';

const orgOf = (principal: Principal): string => {
  if (principal.org === null) throw validation('Pick an organisation first.');
  return principal.org.id;
};

async function mayChange(db: Kysely<CoreTables>, services: AppServices, principal: Principal, projectId: string) {
  try {
    await openForCode(db, services, principal, projectId, 'work');
    return true;
  } catch (error) {
    if (error instanceof HttpError && error.code === 'forbidden') return false;
    throw error;
  }
}

/** Its tables that name a project: let go of when the project is deleted, and swept at boot for orphans. */
const CHECK_BUDGET_PROJECT_TABLES: readonly ProjectTable[] = [
  ['check_budget_decisions', 'project_id'],
  ['check_budget_runs', 'project_id'],
  ['check_budget_plans', 'project_id'],
  ['check_budget_levels', 'project_id'],
];

export const checkBudgetModule = defineModule({
  id: 'check-budget',
  migrations: new URL('./migrations/', import.meta.url),
  hooks: {
    releaseProject: async (projectId, services) =>
      removedAnswer('check-budget', await removeProjectRows(services.db, CHECK_BUDGET_PROJECT_TABLES, [projectId])),
  },
  afterMigrate: async (services) => {
    const orphans = await orphanedProjectIds(services.db, CHECK_BUDGET_PROJECT_TABLES);
    if (orphans.length === 0) return;
    const removed = await removeProjectRows(services.db, CHECK_BUDGET_PROJECT_TABLES, orphans);
    services.log.info(
      { module: 'check-budget', projects: orphans.length, removed },
      'removed rows of deleted projects',
    );
  },
  routes(routes) {
    routes.add(
      'getCheckBudget',
      { query: checkBudgetQuerySchema, response: checkBudgetViewSchema },
      async ({ path, query, ctx }) => {
        const principal = signedIn(ctx);
        const project = await openForCode(ctx.db, ctx.services, principal, path.projectId, 'read');
        const keys: LevelKeys = {
          orgId: orgOf(principal),
          projectId: project.id,
          sessionId: query.sessionId ?? null,
          workflowId: query.workflowId ?? null,
        };
        const canChange = await mayChange(ctx.db, ctx.services, principal, project.id);
        return budgetView(ctx.db, keys, canChange, ctx.services.now());
      },
    );
    routes.add(
      'setCheckBudgetLevel',
      { body: setCheckBudgetLevelRequestSchema, response: checkBudgetViewSchema },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        const project = await openForCode(ctx.db, ctx.services, principal, path.projectId, 'work');
        const orgId = orgOf(principal);
        if (body.scope !== 'project' && (body.scopeId === undefined || body.scopeId === ''))
          throw validation(`A ${body.scope} level names its ${body.scope}.`);
        const scopeId = body.scope === 'project' ? project.id : (body.scopeId ?? '');
        const now = ctx.services.now();
        await writeLevel(
          ctx.db,
          { orgId, projectId: project.id, scope: body.scope, scopeId },
          body,
          principal.userId,
          now,
        );
        const keys: LevelKeys = {
          orgId,
          projectId: project.id,
          sessionId: body.scope === 'session' ? scopeId : null,
          workflowId: body.scope === 'workflow' ? scopeId : null,
        };
        return budgetView(ctx.db, keys, true, now);
      },
    );
    routes.add(
      'decideCheckSuggestion',
      { body: decideCheckSuggestionRequestSchema, response: checkBudgetViewSchema },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        if (!isCheckKind(path.kind)) throw notFound('That check');
        const project = await openForCode(ctx.db, ctx.services, principal, path.projectId, 'work');
        const keys: LevelKeys = { orgId: orgOf(principal), projectId: project.id, sessionId: null, workflowId: null };
        const now = ctx.services.now();
        await decideSuggestion(ctx.db, keys, path.kind, body.decision, principal.userId, now);
        return budgetView(ctx.db, keys, true, now);
      },
    );
    routes.add(
      'listCheckPlans',
      { query: checkPlansQuerySchema, response: checkPlanListSchema },
      async ({ path, query, ctx }) => {
        const principal = signedIn(ctx);
        const project = await openForCode(ctx.db, ctx.services, principal, path.projectId, 'read');
        return { data: await listPlans(ctx.db, orgOf(principal), project.id, query.sessionId) };
      },
    );
  },
});
