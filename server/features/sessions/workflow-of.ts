/**
 * The workflow a session runs for (A2b.16, docs/architecture/check-budget.md § Wiring a host): a session a workflow
 * starts names it (`startSession(…, { workflowId })`), and every task of that session is planned with it as its
 * `workflowId`, so the workflow's own check-budget level is the most specific (workflow > session > project). A
 * subagent's task reads its root session's. Null for a session a person, a schedule or an automation started.
 */
import type { AppServices } from '../../core/module.ts';
import { asOwner, type SessionOwner } from './store.ts';

const MAX_WORKFLOW_ID = 200;

/** Records the workflow that started `sessionId` (once, as it starts). */
export async function recordSessionWorkflow(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  workflowId: string,
): Promise<void> {
  const id = workflowId.trim();
  if (id === '' || id.length > MAX_WORKFLOW_ID) throw new RangeError('a workflow id is 1 to 200 characters');
  await asOwner(services, owner, (db) =>
    db.updateTable('agent_sessions').set({ workflow_id: id }).where('id', '=', sessionId).execute(),
  );
}

/** The workflow that started `sessionId`, or null. */
export async function sessionWorkflowOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<string | null> {
  const row = await asOwner(services, owner, (db) =>
    db.selectFrom('agent_sessions').select('workflow_id').where('id', '=', sessionId).executeTakeFirst(),
  );
  return row?.workflow_id ?? null;
}
