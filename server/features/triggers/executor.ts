/**
 * What a firing does, as queued automation steps (A2b.5), AS the trigger's person (re-checked each run):
 *
 *  - `start`: with a prompt, start a session in the trigger's mode and queue its turn, whose follow-up is `outputs`
 *    (so the outputs carry the session's answer and wait for it, parked turns included); without a prompt, make
 *    the outputs now;
 *  - `outputs`: each output in order, each recorded with its checkpoint `output:<n>` in one transaction, so a resumed
 *    run makes only the ones not yet made.
 *
 * Starting the session happens before its checkpoint: a server killed between the two leaves one empty session
 * behind, never a second turn (the turn is queued under a key per firing).
 *
 * Shadow mode (A5.11) is applied HERE, through the gate ../shadow registers (./state.ts › `AutomationGate`): a trigger
 * in shadow starts its session in plan mode, and its outputs are recorded as what it would have made, never made.
 */
import type { AppServices } from '../../core/module.ts';
import { startSession } from '../sessions/service.ts';
import type { RunContext, RunExecutor } from '../work-queue/runner.ts';
import { workQueueOf } from '../work-queue/state.ts';
import { json, workQueueDb } from '../work-queue/repo.ts';
import { OUTPUTS_STEP, runKeys, START_STEP } from './fire.ts';
import { outputEffect } from './outputs.ts';
import { actionOf, triggersDb, type FiringRow, type TriggerRow } from './repo.ts';
import { triggersOf, type AutomationGate } from './state.ts';

const SESSION_STARTED = 'session';
const outputCheckpoint = (done: number): string => `output:${String(done)}`;

/** How many outputs a checkpoint says are made. */
function outputsDone(checkpoint: string | null): number {
  const match = /^output:(\d+)$/.exec(checkpoint ?? '');
  return match === null ? 0 : Number(match[1]);
}

async function load(services: AppServices, context: RunContext): Promise<{ trigger: TriggerRow; firing: FiringRow }> {
  const work = json(context.row.work);
  if (work.kind !== 'automation_step') throw new Error(`an automation executor was handed ${work.kind} work`);
  const db = triggersDb(services.db);
  // System scope, held to the run's own person: a run only ever carries its own person's firing.
  const firing = await db
    .selectFrom('automation_firings')
    .selectAll()
    .where('id', '=', work.automationRunId)
    .where('user_id', '=', context.row.user_id)
    .executeTakeFirst();
  if (firing === undefined) throw new Error('the firing this run carries is gone');
  const trigger = await db
    .selectFrom('automation_triggers')
    .selectAll()
    .where('id', '=', firing.trigger_id)
    .where('user_id', '=', context.row.user_id)
    .executeTakeFirst();
  if (trigger === undefined) throw new Error('the trigger was deleted');
  return { trigger, firing };
}

/** The gate the executor goes through (A5.11): none when shadow mode does not run here, or the mutant skips it. */
function gateOf(services: AppServices): AutomationGate | null {
  const config = triggersOf(services);
  return config.decide?.ungated === true ? null : (config.gate ?? null);
}

async function makeOutputs(services: AppServices, context: RunContext, trigger: TriggerRow, firing: FiringRow) {
  const action = actionOf(trigger);
  const gate = gateOf(services);
  const make = () => makeEach(services, context, trigger, firing);
  if (gate === null) await make();
  else await gate.outputs(trigger, firing, action.outputs, make);
}

async function makeEach(services: AppServices, context: RunContext, trigger: TriggerRow, firing: FiringRow) {
  const action = actionOf(trigger);
  let text = `${trigger.name} fired (${firing.event_key}).`;
  if (action.prompt !== null) {
    const turn = await workQueueDb(services.db)
      .selectFrom('work_runs')
      .select(['result'])
      .where('user_id', '=', trigger.user_id)
      .where('dedupe_key', '=', runKeys(firing.id).turn)
      .executeTakeFirst();
    text = turn?.result ?? text;
  }
  for (let position = outputsDone(context.row.checkpoint); position < action.outputs.length; position += 1) {
    context.signal.throwIfAborted();
    const output = action.outputs[position];
    if (output === undefined) break;
    const effect = await outputEffect(services, context, output, { trigger, firing, position, text });
    await context.advance(outputCheckpoint(position + 1), effect);
  }
}

export function automationExecutor(services: AppServices): RunExecutor {
  return async (context) => {
    const work = json(context.row.work);
    if (work.kind !== 'automation_step') throw new Error(`an automation executor was handed ${work.kind} work`);
    const { trigger, firing } = await load(services, context);
    const action = actionOf(trigger);
    if (work.stepId === OUTPUTS_STEP || action.prompt === null) {
      await makeOutputs(services, context, trigger, firing);
      return;
    }
    if (work.stepId !== START_STEP || context.row.checkpoint === SESSION_STARTED) return;
    // In shadow (A5.11) the session decides and acts on nothing: plan mode, whatever the automation's own mode.
    const gate = gateOf(services);
    const acting = gate === null || (await gate.acts(trigger));
    const session = await startSession(services, context.principal, trigger.project_id, {
      title: trigger.name,
      mode: acting ? action.mode : 'plan',
    });
    const keys = runKeys(firing.id);
    const queue = workQueueOf(services).queue;
    await context.advance(SESSION_STARTED, async (trx) => {
      await triggersDb(trx)
        .updateTable('automation_firings')
        .set({ session_id: session.id })
        .where('id', '=', firing.id)
        .execute();
      await queue.enqueue(
        {
          owner: { userId: trigger.user_id, orgId: trigger.org_id },
          projectId: trigger.project_id,
          work: { kind: 'turn', sessionId: session.id, input: action.prompt ?? '' },
          ledger: { kind: 'session', projectId: trigger.project_id, sessionId: session.id },
          budget: json(context.row.budget),
          dedupeKey: keys.turn,
          followUp: {
            work: { kind: 'automation_step', automationRunId: firing.id, stepId: OUTPUTS_STEP },
            ledger: { kind: 'automationRun', projectId: trigger.project_id, runId: firing.id },
            dedupeKey: keys.outputs,
          },
        },
        trx,
      );
    });
  };
}
