/**
 * The agent's `progress` folder for one person (packages/agent-runtime/src/tools/progress): `get_plan_progress` reads
 * the same board the page shows, in the person's own tenant transaction, so the agent sees what the person sees.
 *
 * The hook (cc55's sessions wiring): `attachHostExtension(ports, PROGRESS, progressToolPort(services, principal))`
 * beside the lanes extension, and `progress` in the session's tool folders.
 */
import type { ProgressToolPort, ProgressToolView } from '@cuckcode/agent-runtime/tools';
import type { ProgressView } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { progressView } from './service.ts';
import { progressSource } from './source.ts';

/** The board as the model reads it: names and states, none of the page's ids. */
export function toolView(view: ProgressView): ProgressToolView {
  const board = view.board;
  return {
    plans: view.plans,
    board:
      board === null
        ? null
        : {
            plan: board.plan.path,
            totals: board.totals,
            waves: board.waves.map(({ key, counts }) => ({ key, counts })),
            phases: board.phases.map(({ key, counts }) => ({ key, counts })),
            lanesAvailable: board.lanesAvailable,
            lanes: board.lanes.map(({ title, branch, status, currentStep, lastActivityAt, quiet }) => ({
              title,
              branch,
              status,
              currentStep,
              lastActivityAt,
              quiet,
            })),
            blocked: board.blocked.map((line) => ({
              id: line.id,
              title: line.title,
              waitsOn: line.blockers.map(({ kind, text, state }) => ({ kind, text, state })),
            })),
            questions: board.questions.map((question) => ({
              question: question.question,
              assumption: question.assumption,
              recommended: question.recommended,
              unblocks: question.unblocks.map((line) => line.id),
            })),
            generatedAt: board.generatedAt,
          },
  };
}

export function progressToolPort(services: AppServices, principal: Principal): ProgressToolPort {
  return {
    view: (projectId, plan) =>
      withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, async (db) => {
        const project = await openForCode(db, services, principal, projectId, 'read');
        const source = progressSource(services, db, principal, project, 'read');
        return toolView(source === null ? { plans: [], board: null } : await progressView(source, plan));
      }),
  };
}
