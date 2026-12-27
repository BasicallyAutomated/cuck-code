/**
 * The supervisor's model judgment on the check budget (A2b.16): `budgetedJudgment` decorates the supervisor's
 * `JudgmentPort` with `checkBudgetHost(...).check({ kind: 'supervisor', ... })`, so a session whose plan skips the
 * supervisor check gets no model call (its mechanical checks still run, in ../supervisor/checks.ts), and each judgment
 * that ran records whether it caught drift. A judgment the budget skips answers "on track, not checked": it never
 * acts on its own. Full access requires it (the planner), so it is never skipped there.
 *
 * The supervisor's code is untouched: `installBudgetedJudgment` swaps the port through `configureSupervisor`, once per
 * app (the sessions host calls it). Without an organisation or a session the judgment runs as before.
 */
import type { AppServices } from '../../core/module.ts';
import type { Judgment, JudgmentPort } from '../supervisor/judgment.ts';
import { configureSupervisor, supervisorOf } from '../supervisor/state.ts';
import { checkBudgetHost } from './host.ts';

export const SUPERVISOR_SKIPPED_REASON = 'the check budget skips the supervisor’s judgment for this task';

export function budgetedJudgment(services: AppServices, inner: JudgmentPort): JudgmentPort {
  return {
    async judge(request, signal) {
      const orgId = request.owner.orgId;
      const ledger = request.ledger;
      if (orgId === null || ledger.kind === 'project' || ledger.kind === 'automationRun')
        return inner.judge(request, signal);
      const host = checkBudgetHost(services, { userId: request.owner.userId, orgId });
      const checked = await host.check<Judgment>({
        kind: 'supervisor',
        projectId: ledger.projectId,
        sessionId: ledger.sessionId,
        taskId: null,
        run: () => inner.judge(request, signal),
        skipped: () => ({ verdict: 'on_track', reason: SUPERVISOR_SKIPPED_REASON }),
        caught: (judgment) => judgment.verdict !== 'on_track',
      });
      return checked.result;
    },
  };
}

const installed = new WeakSet<AppServices>();

/** Puts the app's supervisor judgment on the check budget (once per app; a later `configureSupervisor` wins). */
export function installBudgetedJudgment(services: AppServices): void {
  if (installed.has(services)) return;
  installed.add(services);
  const current = supervisorOf(services).judgment;
  if (current !== null) configureSupervisor(services, { judgment: budgetedJudgment(services, current) });
}
