/**
 * What each rung of the ladder DOES on this server, through the modules that own the thing acted on:
 *
 *   nudge                    a status-check turn on the session, queued through the durable queue (cc28); for a
 *                            queued run that has not started, the queue's worker is asked to claim again
 *   restart_from_checkpoint  the live turn is stopped and its queued run handed back to the queue, which resumes it
 *                            from its last finished step (the run's checkpoint); a session with no run gets a queued
 *                            "continue" turn
 *   stronger_model           the next stronger model of the coder chain, one tier up (@cuckcode/model-routing's
 *                            `escalate`, read only); recorded on the target for the session's next turn
 *   pause                    the live turn is stopped and the session's running runs PARKED through their own lease
 *                            (waiting on the person, with the inbox item); its queued work parks at its claim while
 *                            that item is open (./hold.ts)
 *   reassign                 the person whose session it is is told it needs them
 *
 * Each answers the action as taken, or null when it cannot be taken here (no session, no stronger model): the
 * ladder then takes the rung above. A turn queued here for a session still answering (a nudge mid-turn, a restart's
 * "continue" while the stopped turn winds down) waits in the queue and starts once the session is idle
 * (../work-queue/waits.ts), never claimed into "This session is already answering." (2026-11-29: both failed 6 and 8
 * ms after they were queued). While the engine's own background agents work, no rung that stops the turn is taken
 * (./ladder.ts › `rungWithBackground`).
 */
import type { LedgerContext, Mode, RunLease, SupervisorAction } from '@cuckcode/agent-runtime';
import { catalogueOf, chainFor, defaultChains, escalate, usableCatalogue, type Tier } from '@cuckcode/model-routing';
import { sql } from 'kysely';
import type { AppServices } from '../../core/module.ts';
import { liveTurnsOf } from '../sessions/live.ts';
import {
  goalUnder,
  SUPERVISOR_ASK,
  SUPERVISOR_CHECK,
  SUPERVISOR_GOAL,
  SUPERVISOR_PLAN_ASK,
  SUPERVISOR_PLAN_MODE,
  SUPERVISOR_RESTART_ASK,
  SUPERVISOR_RESTARTED,
} from '../sessions/system-notes.ts';
import type { SessionTables } from '../sessions/store.ts';
import { workQueueDb, type WorkRunRow } from '../work-queue/repo.ts';
import { workQueueOf } from '../work-queue/state.ts';
import type { TargetSnapshot } from './checks.ts';
import { supervisorDb } from './repo.ts';

export interface ActionContext {
  readonly snapshot: TargetSnapshot;
  readonly eventId: string;
  readonly evidence: string;
  /** The inbox item this step filed (a pause's park reason names it). */
  readonly attentionId: string;
}

export interface SupervisorEffects {
  nudge(context: ActionContext): Promise<SupervisorAction | null>;
  restart(context: ActionContext): Promise<SupervisorAction | null>;
  strongerModel(context: ActionContext): Promise<SupervisorAction | null>;
  pause(context: ActionContext): Promise<SupervisorAction | null>;
  reassign(context: ActionContext): Promise<SupervisorAction | null>;
}

/**
 * The status check (DESIGN: "restates the goal and asks for its next concrete step"). In Plan mode the next step is
 * the plan, never code: writing files is off there, and the check says so and names submit_plan.
 */
export function nudgeMessage(goal: string, evidence: string, mode: Mode | null = null): string {
  const plan = mode === 'plan';
  return [
    `${SUPERVISOR_CHECK}${evidence}.`,
    ...(plan ? [SUPERVISOR_PLAN_MODE] : []),
    `${SUPERVISOR_GOAL}${goal.slice(0, 1_000)}`,
    plan ? SUPERVISOR_PLAN_ASK : SUPERVISOR_ASK,
  ].join('\n');
}

/**
 * A restart's turn: the status check with its reason first, so it reads as the supervisor's note and never as the
 * person's message sent again (2026-12-20); the person's goal under it, and the ask to carry on (in Plan mode,
 * the way out: submit_plan).
 */
export function restartMessage(goal: string, evidence: string, mode: Mode | null = null): string {
  const plan = mode === 'plan';
  return [
    `${SUPERVISOR_CHECK}${evidence}. ${SUPERVISOR_RESTARTED}`,
    ...(plan ? [SUPERVISOR_PLAN_MODE] : []),
    `${SUPERVISOR_GOAL}${goalUnder(goal).slice(0, 1_000)}`,
    plan ? SUPERVISOR_PLAN_ASK : SUPERVISOR_RESTART_ASK,
  ].join('\n');
}

const leaseOf = (row: WorkRunRow): RunLease | null =>
  row.holder === null || row.lease_expires_at === null
    ? null
    : { runId: row.id, holder: row.holder, expiresAt: row.lease_expires_at.getTime() };

/** The session's runs in `states` (a turn or a subagent run on it). */
async function runsOf(services: AppServices, sessionId: string, states: readonly WorkRunRow['state'][]) {
  return workQueueDb(services.db)
    .selectFrom('work_runs')
    .selectAll()
    .where('state', 'in', states)
    .where(sql<string>`work ->> 'sessionId'`, '=', sessionId)
    .execute();
}

async function sessionLedger(services: AppServices, sessionId: string): Promise<LedgerContext | null> {
  const row = await services.db
    .$extendTables<SessionTables>()
    .selectFrom('agent_sessions')
    .select('ledger')
    .where('id', '=', sessionId)
    .executeTakeFirst();
  if (row === undefined) return null;
  return (typeof row.ledger === 'string' ? JSON.parse(row.ledger) : row.ledger) as LedgerContext;
}

/** Queues a turn on the session as its person (one per supervisor step: the event id is the dedupe key). */
async function queueTurn(services: AppServices, context: ActionContext, kind: string, input: string): Promise<boolean> {
  const { snapshot } = context;
  if (snapshot.sessionId === null || snapshot.target.kind !== 'session') return false;
  const ledger = await sessionLedger(services, snapshot.sessionId);
  if (ledger === null) return false;
  await workQueueOf(services).queue.enqueue({
    owner: snapshot.owner,
    projectId: snapshot.projectId,
    work: { kind: 'turn', sessionId: snapshot.sessionId, input },
    ledger,
    budget: { maxCostUsd: null, maxWallMs: null },
    priority: 1,
    dedupeKey: `supervisor:${kind}:${context.eventId}`,
  });
  void workQueueOf(services).runner?.tick();
  return true;
}

function stopLiveTurn(services: AppServices, sessionId: string | null): boolean {
  if (sessionId === null) return false;
  const live = liveTurnsOf(services);
  const turnId = live.running(sessionId);
  return turnId !== null && live.cancel(turnId);
}

export function serverEffects(services: AppServices): SupervisorEffects {
  const queue = () => workQueueOf(services).queue;
  return {
    async nudge(context) {
      const message = nudgeMessage(context.snapshot.goal, context.evidence, context.snapshot.mode ?? null);
      if (context.snapshot.key.startsWith('run:')) {
        await workQueueOf(services).runner?.tick();
        return { kind: 'nudge', message: 'the queue was asked to start the run' };
      }
      return (await queueTurn(services, context, 'nudge', message)) ? { kind: 'nudge', message } : null;
    },

    async restart(context) {
      const { sessionId } = context.snapshot;
      if (sessionId === null || context.snapshot.key.startsWith('run:')) return null;
      stopLiveTurn(services, sessionId);
      const running = await runsOf(services, sessionId, ['running']);
      for (const row of running) {
        const lease = leaseOf(row);
        if (lease !== null) await queue().release(lease);
      }
      const first = running[0];
      if (first !== undefined) {
        void workQueueOf(services).runner?.tick();
        return { kind: 'restart_from_checkpoint', checkpointId: first.checkpoint };
      }
      const queued = await queueTurn(
        services,
        context,
        'restart',
        restartMessage(context.snapshot.goal, context.evidence, context.snapshot.mode ?? null),
      );
      return queued ? { kind: 'restart_from_checkpoint', checkpointId: null } : null;
    },

    async strongerModel(context) {
      // The coder default over the models the vendors still list (a retired one is never the stronger model). Who pays
      // is the call's business: an override nobody can pay for is skipped there, with a hop that says so.
      const usable = usableCatalogue();
      const chain = chainFor(defaultChains({ models: [...usable.values()] }), 'coder');
      if (chain === null) return null;
      const from: Tier = context.snapshot.tier ?? 'standard';
      const walk = escalate(chain.entries, usable, from, { now: services.now().toISOString(), known: catalogueOf() });
      const to = walk?.candidates[0];
      if (to === undefined) return null;
      await supervisorDb(services.db)
        .updateTable('supervisor_targets')
        .set({ model_override: to.modelId })
        .where('target_key', '=', context.snapshot.key)
        .execute();
      return { kind: 'stronger_model', fromModelId: context.snapshot.modelId, toModelId: to.modelId };
    },

    async pause(context) {
      const { sessionId } = context.snapshot;
      stopLiveTurn(services, sessionId);
      let parked = 0;
      if (sessionId !== null) {
        for (const row of await runsOf(services, sessionId, ['running'])) {
          const lease = leaseOf(row);
          if (lease === null) continue;
          await queue().park(lease, {
            kind: 'waiting_on_person',
            attentionId: context.attentionId,
            personId: context.snapshot.owner.userId,
          });
          parked += 1;
        }
      }
      await supervisorDb(services.db)
        .updateTable('supervisor_targets')
        .set({ hold_attention_id: context.attentionId })
        .where('target_key', '=', context.snapshot.key)
        .execute();
      const what = parked === 1 ? 'its run is parked' : `${String(parked)} runs are parked`;
      return { kind: 'pause', reason: `${context.evidence}; ${what} until you look at it` };
    },

    async reassign(context) {
      const { owner } = context.snapshot;
      await supervisorDb(services.db)
        .updateTable('supervisor_targets')
        .set({ hold_attention_id: context.attentionId })
        .where('target_key', '=', context.snapshot.key)
        .execute();
      await services.hooks.notify(services.db, {
        userId: owner.userId,
        orgId: owner.orgId,
        kind: 'assignment',
        title: 'An agent is handed back to you',
        body: `${context.snapshot.title === '' ? 'A session' : context.snapshot.title}: ${context.evidence}`,
        subject: { kind: 'attention', id: context.attentionId },
      });
      return { kind: 'reassign', toPersonId: owner.userId, notify: [owner.userId] };
    },
  };
}
