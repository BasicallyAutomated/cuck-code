/**
 * Closing a plan (2026-11-29). The person's Close plan
 * (the plan panel, the plan card, `/plan done`) closes the session's open plan record (the runtime's `closeSessionPlan`:
 * its open steps kept as left open) AND marks the project's plan document closed with a status line, never deleting
 * it: the session-end gate asks for an OPEN plan's progress only, and a later session reads a closed one as history
 * (../memory/documents/exec-plan.ts › planDocumentEnded). The agent is told at its next step boundary.
 */
import type { PlanRecord } from '@cuckcode/agent-runtime';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { planDocumentEnded, withPlanStatus } from '../memory/documents/exec-plan.ts';
import { callerOf } from '../memory/engine.ts';
import { documentsDb } from '../memory/documents/repo.ts';
import { ProjectDocumentsService } from '../memory/documents/service.ts';
import { projectIdsFromMembership } from '../memory/project-membership.ts';

const leftOpenOf = (plan: PlanRecord): string =>
  (plan.closure?.leftOpen ?? [])
    .map((id) => {
      const title = plan.document.steps.find((step) => step.id === id)?.title;
      return title === undefined ? id : `${id} "${title}"`;
    })
    .join(', ');

/** The plan document's status line for a close on `at` (the plan record's, when one was closed with it). */
export function closedStatusLine(at: Date, plan: PlanRecord | null): string {
  const day = at.toISOString().slice(0, 10);
  if (plan === null) return `Status: closed on ${day} by the person.`;
  const left = leftOpenOf(plan);
  return left === ''
    ? `Status: done on ${day}: every step of "${plan.document.title}" was finished.`
    : `Status: closed on ${day} by the person: set aside, not finished (left open: ${left}).`;
}

/**
 * Marks the project's plan document closed (a new version, the person's), when there is one and it is still open.
 * True when it wrote; false when there is none, it was closed already, or the documents cannot be reached here.
 */
export async function markPlanDocumentClosed(
  services: AppServices,
  principal: Principal,
  input: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly at: Date;
    readonly plan: PlanRecord | null;
  },
): Promise<boolean> {
  const orgId = principal.org?.id;
  if (orgId === undefined || !moduleRuns(services, 'memory-documents')) return false;
  try {
    const service = new ProjectDocumentsService(documentsDb(services.db), orgId, services.now);
    const caller = callerOf(principal, await projectIdsFromMembership(principal, services));
    const { current } = await service.versions(caller, input.projectId, 'plan');
    if (current === null || planDocumentEnded(current.body)) return false;
    await service.write(caller, {
      projectId: input.projectId,
      kind: 'plan',
      body: withPlanStatus(current.body, closedStatusLine(input.at, input.plan)),
      author: { kind: 'person', id: principal.userId, sessionId: input.sessionId },
      baseVersion: current.version,
    });
    return true;
  } catch (error) {
    services.log.warn(
      { err: error, projectId: input.projectId },
      'plans: the plan document could not be marked closed',
    );
    return false;
  }
}

/** What the agent is told when the person closed the plan (its next step boundary, else its next turn). */
export function closedNote(plan: PlanRecord | null, documentClosed: boolean): string {
  if (plan === null)
    return "The person closed the project's plan document: it no longer asks for progress. Work on what they ask next.";
  const doc = documentClosed ? " The project's plan document is marked closed too." : '';
  const left = leftOpenOf(plan);
  return [
    `The person closed plan "${plan.document.title}" (version ${String(plan.version)})`,
    left === '' ? ': every step was finished.' : `; these steps were left open and are set aside: ${left}.`,
    ' It no longer holds your changes: do not continue its steps or update its progress unless the person asks, and work on what they ask next.',
    doc,
  ].join('');
}
