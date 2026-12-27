/**
 * The supervisor's rule for workflows (A4g.7; DESIGN § Loops: "the supervisor treats a loop that stops converging as
 * stuck"). A workflow run whose converge loop used every round it was allowed without settling raises `loop.stuck`;
 * the workflows module hands the run's stuck loops here when the run ends, and the supervisor:
 *
 *  1. files a high-urgency item in the person's attention inbox (pushed), naming the loop and its rounds;
 *  2. takes the PAUSE rung at once: a finished run has no turn to nudge and no checkpoint to restart, and another
 *     run would spend the same rounds again, so the workflow is HELD (the target's hold names the item) and its next
 *     run is refused until the item is dealt with (`workflowHold`);
 *  3. writes the step on the workflow's target (`workflow:<id>`, signal `looping`, light red) in supervisor_events,
 *     like every other step it takes.
 *
 * Additive: the session checks (./checks.ts) and the ladder (./ladder.ts) are untouched. System scope, like the pass.
 */
import { randomUUID } from 'node:crypto';
import type { SupervisorAction, SupervisorSignal } from '@cuckcode/agent-runtime';
import type { AppServices } from '../../core/module.ts';
import { attentionDb } from '../attention/repo.ts';
import { fileItem } from '../attention/service.ts';
import { supervisorDb } from './repo.ts';
import { protectionsFor } from './protections.ts';
import { supervisorOf } from './state.ts';

export interface StuckLoop {
  readonly id: string;
  readonly rounds: number;
  readonly max: number;
}

export interface StuckWorkflowRun {
  readonly owner: { readonly userId: string; readonly orgId: string | null };
  readonly projectId: string;
  readonly workflowId: string;
  readonly workflowName: string;
  readonly runId: string;
  readonly loops: readonly StuckLoop[];
}

export interface StuckFlagged {
  readonly eventId: string;
  readonly attentionId: string;
  readonly signal: SupervisorSignal;
  readonly action: SupervisorAction;
}

export const workflowTargetKey = (workflowId: string): string => `workflow:${workflowId}`;

/**
 * Flags a run's stuck loops and holds the workflow; null when there is nothing stuck, the rule is off, or the project
 * turned loop protection off (./protections.ts: then nothing is filed, held or written).
 */
export async function superviseStuckLoops(services: AppServices, run: StuckWorkflowRun): Promise<StuckFlagged | null> {
  const { rules } = supervisorOf(services);
  if (rules.flagsStuckLoops === false || run.loops.length === 0) return null;
  if (!(await protectionsFor(services.db, run.owner.orgId, run.projectId)).effective.loops) return null;
  const now = services.now();
  const key = workflowTargetKey(run.workflowId);
  const loops = run.loops.map((loop) => `${loop.id} (${String(loop.rounds)} of ${String(loop.max)} rounds)`);
  const evidence = `the converge loop ${loops.join(', ')} used every round without converging`;
  const target: SupervisorSignal['target'] = { kind: 'automation', automationRunId: run.runId };
  const signal: SupervisorSignal = { kind: 'looping', target, evidence, source: 'mechanical', at: now.getTime() };
  const db = supervisorDb(services.db);
  await db
    .insertInto('supervisor_targets')
    .values({
      target_key: key,
      user_id: run.owner.userId,
      org_id: run.owner.orgId,
      project_id: run.projectId,
      session_id: null,
      target: JSON.stringify(target),
      signal: null,
      last_action: null,
      last_action_at: null,
      health: 'green',
      judged_at: null,
      model_override: null,
      hold_attention_id: null,
      updated_at: now,
    })
    .onConflict((conflict) => conflict.column('target_key').doNothing())
    .execute();
  const eventId = randomUUID();
  const filed = await fileItem(services.db, services, run.owner, {
    kind: 'supervisor',
    dedupeKey: `supervisor:${eventId}`,
    projectId: run.projectId,
    source: { kind: 'automation', automationRunId: run.runId },
    title: `${run.workflowName}: ${evidence}`,
    partId: null,
    urgency: 'high',
    push: true,
  });
  const action: SupervisorAction = {
    kind: 'pause',
    reason: `${evidence}; the workflow is held until you look at it`,
  };
  await db
    .updateTable('supervisor_targets')
    .set({
      target: JSON.stringify(target),
      signal: 'looping',
      last_action: 'pause',
      last_action_at: now,
      health: 'red',
      hold_attention_id: filed.id,
      updated_at: now,
    })
    .where('target_key', '=', key)
    .execute();
  await db
    .insertInto('supervisor_events')
    .values({
      id: eventId,
      target_key: key,
      user_id: run.owner.userId,
      org_id: run.owner.orgId,
      project_id: run.projectId,
      session_id: null,
      signal: JSON.stringify(signal),
      action: JSON.stringify(action),
      health: 'red',
      ledger: JSON.stringify(null),
      attention_id: filed.id,
      at: now,
    })
    .execute();
  return { eventId, attentionId: filed.id, signal, action };
}

/** The open inbox item holding the workflow (a stuck loop the person has not dealt with yet), or null. */
export async function workflowHold(services: AppServices, workflowId: string): Promise<string | null> {
  const row = await supervisorDb(services.db)
    .selectFrom('supervisor_targets')
    .select('hold_attention_id')
    .where('target_key', '=', workflowTargetKey(workflowId))
    .executeTakeFirst();
  const held = row?.hold_attention_id ?? null;
  if (held === null) return null;
  const item = await attentionDb(services.db)
    .selectFrom('attention_items')
    .select('status')
    .where('id', '=', held)
    .executeTakeFirst();
  return item?.status === 'open' ? held : null;
}
