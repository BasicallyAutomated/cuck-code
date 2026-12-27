/**
 * What a fired slot does (A5.5), as the schedule's person (the queue re-resolves them at each run):
 *
 *  - a `prompt` schedule starts a NEW session in the schedule's mode, records it on the run, and queues the session's
 *    turn with the prompt, in one step (`session`), so a resumed run never starts a second turn (the turn is keyed by
 *    the run);
 *  - any other kind runs the action its module registered (`setScheduleAction`: the dependency watch, A5.12).
 *
 * A schedule's runs are `automation_step` work like the triggers' (./store.ts), told apart by their step
 * (`SCHEDULE_STEP`): `scheduleStepExecutor` takes those and hands every other step to the executor that was there.
 */
import type { AppServices } from '../../core/module.ts';
import { startSession } from '../sessions/service.ts';
import { json } from '../work-queue/repo.ts';
import type { RunContext, RunExecutor } from '../work-queue/runner.ts';
import { workQueueOf } from '../work-queue/state.ts';
import { schedulesDb, type ScheduleRow, type ScheduleRunRow } from './repo.ts';
import { schedulesOf } from './state.ts';
import { SCHEDULE_STEP, scheduleTurnKey } from './store.ts';

const SESSION_STARTED = 'session';
const TITLE_LIMIT = 60;

async function load(
  services: AppServices,
  context: RunContext,
  runId: string,
): Promise<{ schedule: ScheduleRow; run: ScheduleRunRow }> {
  const db = schedulesDb(services.db);
  // System scope, held to the run's own person: a run only ever carries its own person's schedule.
  const run = await db
    .selectFrom('code_schedule_runs')
    .selectAll()
    .where('id', '=', runId)
    .where('user_id', '=', context.row.user_id)
    .executeTakeFirst();
  if (run === undefined) throw new Error('the scheduled run this work carries is gone');
  const schedule = await db
    .selectFrom('code_schedules')
    .selectAll()
    .where('id', '=', run.schedule_id)
    .where('user_id', '=', context.row.user_id)
    .executeTakeFirst();
  if (schedule === undefined) throw new Error('the schedule was deleted');
  return { schedule, run };
}

async function startPrompt(services: AppServices, context: RunContext, schedule: ScheduleRow, run: ScheduleRunRow) {
  if (context.row.checkpoint === SESSION_STARTED) return;
  const title =
    schedule.prompt.length > TITLE_LIMIT ? `${schedule.prompt.slice(0, TITLE_LIMIT - 1)}…` : schedule.prompt;
  const session = await startSession(services, context.principal, schedule.project_id, { title, mode: schedule.mode });
  const queue = workQueueOf(services).queue;
  await context.advance(SESSION_STARTED, async (trx) => {
    await schedulesDb(trx)
      .updateTable('code_schedule_runs')
      .set({ session_id: session.id })
      .where('id', '=', run.id)
      .execute();
    await queue.enqueue(
      {
        owner: { userId: schedule.user_id, orgId: schedule.org_id },
        projectId: schedule.project_id,
        work: { kind: 'turn', sessionId: session.id, input: schedule.prompt },
        ledger: { kind: 'session', projectId: schedule.project_id, sessionId: session.id },
        budget: json(context.row.budget),
        dedupeKey: scheduleTurnKey(run.id),
      },
      trx,
    );
  });
}

export function scheduleExecutor(services: AppServices): RunExecutor {
  return async (context) => {
    const work = json(context.row.work);
    if (work.kind !== 'automation_step' || work.stepId !== SCHEDULE_STEP)
      throw new Error('a schedule executor was handed other work');
    const { schedule, run } = await load(services, context, work.automationRunId);
    if (schedule.kind === 'prompt') {
      await startPrompt(services, context, schedule, run);
      return;
    }
    const action = schedulesOf(services).actions.get(schedule.kind);
    if (action === undefined) throw new Error(`nothing on this server runs ${schedule.kind} schedules`);
    await action(context, schedule, run);
  };
}

/** The `automation_step` executor: a schedule's step here, any other to `previous` (the triggers'). */
export function scheduleStepExecutor(services: AppServices, previous: RunExecutor | undefined): RunExecutor {
  const own = scheduleExecutor(services);
  return (context) => {
    const work = json(context.row.work);
    if (work.kind === 'automation_step' && work.stepId === SCHEDULE_STEP) return own(context);
    if (previous === undefined) throw new Error('no executor for this automation step');
    return previous(context);
  };
}
