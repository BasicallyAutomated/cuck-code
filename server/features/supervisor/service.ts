/**
 * One pass of the supervisor (every minute, and on an event for one session): each watched target is read
 * (./snapshot.ts), checked (./checks.ts, then the cheap model's judgment when its slot is due and nothing mechanical
 * holds), and the ladder decides (./ladder.ts). A step taken is filed in the attention inbox FIRST (the pause names
 * that item), then done (./effects.ts), then written on the session (`supervisor_events`) with its light.
 * System scope throughout: the supervisor watches every person's agents and writes each step as that person's row.
 * A check whose protection the project (or its organisation) turned off is not made (./protections.ts).
 */
import { randomUUID } from 'node:crypto';
import type {
  LedgerContext,
  SupervisorAction,
  SupervisorActionKind,
  SupervisorSignal,
  SupervisorSignalKind,
} from '@cuckcode/agent-runtime';
import type { AttentionSource } from '../../../src/api/contract/attention.ts';
import type { SupervisorProtectionValues } from '../../../src/api/contract/index.ts';
import { yieldToEventLoop } from '../../core/jobs/yield.ts';
import type { AppServices } from '../../core/module.ts';
import { fileItem } from '../attention/service.ts';
import { attentionDb } from '../attention/repo.ts';
import { mechanicalSignal, type TargetSnapshot } from './checks.ts';
import type { ActionContext, SupervisorEffects } from './effects.ts';
import { decide, healthOf, rungForSignal, rungWithBackground, skipTo } from './ladder.ts';
import { supervisorDb, type TargetRow } from './repo.ts';
import type { SupervisorThresholds } from './rules.ts';
import { ALL_PROTECTIONS_ON, chatProtectionLayer, protectionsFor } from './protections.ts';
import { queuedSnapshots, sessionSnapshot, watchedSessions } from './snapshot.ts';
import { supervisorOf } from './state.ts';
import { thresholdsFor } from './thresholds.ts';

const MINUTE = 60_000;

export interface StepTaken {
  readonly key: string;
  readonly signal: SupervisorSignal;
  readonly action: SupervisorAction;
}

export interface PassReport {
  readonly watched: number;
  readonly steps: readonly StepTaken[];
}

async function ensureTarget(services: AppServices, snapshot: TargetSnapshot): Promise<TargetRow> {
  const db = supervisorDb(services.db);
  await db
    .insertInto('supervisor_targets')
    .values({
      target_key: snapshot.key,
      user_id: snapshot.owner.userId,
      org_id: snapshot.owner.orgId,
      project_id: snapshot.projectId,
      session_id: snapshot.sessionId,
      target: JSON.stringify(snapshot.target),
      signal: null,
      last_action: null,
      last_action_at: null,
      health: 'green',
      judged_at: null,
      model_override: null,
      hold_attention_id: null,
      updated_at: services.now(),
    })
    .onConflict((conflict) => conflict.column('target_key').doNothing())
    .execute();
  return db
    .selectFrom('supervisor_targets')
    .selectAll()
    .where('target_key', '=', snapshot.key)
    .executeTakeFirstOrThrow();
}

/** Claims the target's judgment slot (one judgment per slot, however many servers tick). */
async function claimJudgment(services: AppServices, key: string, everyMinutes: number): Promise<boolean> {
  const now = services.now();
  const claimed = await supervisorDb(services.db)
    .updateTable('supervisor_targets')
    .set({ judged_at: now })
    .where('target_key', '=', key)
    .where((eb) =>
      eb.or([eb('judged_at', 'is', null), eb('judged_at', '<=', new Date(now.getTime() - everyMinutes * MINUTE))]),
    )
    .returning('target_key')
    .executeTakeFirst();
  return claimed !== undefined;
}

async function judged(
  services: AppServices,
  snapshot: TargetSnapshot,
  thresholds: SupervisorThresholds,
  protections: SupervisorProtectionValues,
): Promise<{ signal: SupervisorSignal; ledger: LedgerContext } | null> {
  const { judgment, rules } = supervisorOf(services);
  // The progress check off: the cheap model is never asked (and its slot never claimed).
  if (!protections.progressCheck || judgment === null || !snapshot.running || snapshot.sessionId === null) return null;
  // A turn that has not run a judgment slot's length, or has made no tool step yet, has no trail to judge: it is left
  // alone, and its slot is not used up (2026-12-01, "SlingShot Example": the first pass after each turn began judged
  // it 41 seconds in, still reasoning before its first call, and the empty trail read "no recent steps have been
  // recorded, so no progress has been made"). The mechanical checks still watch it (a stall, a loop, a burn).
  if (snapshot.toolSteps.length === 0) return null;
  const turnStartedAt = snapshot.turnStartedAt ?? null;
  const now = services.now().getTime();
  if (turnStartedAt !== null && now - turnStartedAt < thresholds.judgeEveryMinutes * MINUTE) return null;
  if (!(await claimJudgment(services, snapshot.key, thresholds.judgeEveryMinutes))) return null;
  const ledger: LedgerContext = { kind: 'session', projectId: snapshot.projectId, sessionId: snapshot.sessionId };
  const trail = snapshot.toolSteps.map(
    (step) => `${step.name} ${step.error === null ? 'ok' : `failed: ${step.error}`}`,
  );
  try {
    const answer = await judgment.judge(
      { goal: snapshot.goal, trail, mode: snapshot.mode ?? null, ledger, owner: snapshot.owner },
      AbortSignal.timeout(60_000),
    );
    if (!rules.readsJudgment || answer.verdict === 'on_track') return null;
    const signal: SupervisorSignal = {
      kind: 'drifting',
      target: snapshot.target,
      evidence: `the progress check says ${answer.verdict === 'stuck' ? 'stuck' : 'drifting'}: ${answer.reason}`,
      source: 'judgment',
      at: services.now().getTime(),
    };
    return { signal, ledger };
  } catch (error) {
    services.log.warn({ err: error, target: snapshot.key }, 'supervisor: the progress check failed');
    return null;
  }
}

const RUNGS: Readonly<Record<SupervisorActionKind, keyof SupervisorEffects>> = {
  nudge: 'nudge',
  restart_from_checkpoint: 'restart',
  stronger_model: 'strongerModel',
  pause: 'pause',
  reassign: 'reassign',
};

/**
 * Takes `first`, or the next rung up when it cannot be taken here (reassign always can). While the engine's
 * background agents work (`background`), no rung that stops the turn is taken, climbed to or not (./ladder.ts ›
 * `rungWithBackground`).
 */
async function act(
  effects: SupervisorEffects,
  first: SupervisorActionKind,
  context: ActionContext,
  background: boolean,
  signal: SupervisorSignalKind,
) {
  const rung = (action: SupervisorActionKind) => rungWithBackground(rungForSignal(action, signal), background);
  let kind = rung(first);
  for (;;) {
    const action = await effects[RUNGS[kind]](context);
    if (action !== null || kind === 'reassign')
      return action ?? ({ kind: 'reassign', toPersonId: null, notify: [] } as const);
    kind = rung(skipTo(kind));
  }
}

function sourceOf(snapshot: TargetSnapshot): AttentionSource {
  if (snapshot.key.startsWith('run:')) return { kind: 'run', runId: snapshot.key.slice(4) };
  if (snapshot.target.kind === 'automation')
    return { kind: 'automation', automationRunId: snapshot.target.automationRunId };
  if (snapshot.target.kind === 'task') return { kind: 'run', runId: snapshot.target.taskId };
  return { kind: 'session', sessionId: snapshot.target.sessionId };
}

async function holdOpen(services: AppServices, row: TargetRow): Promise<boolean> {
  if (row.hold_attention_id === null) return false;
  const item = await attentionDb(services.db)
    .selectFrom('attention_items')
    .select('status')
    .where('id', '=', row.hold_attention_id)
    .executeTakeFirst();
  return item?.status === 'open';
}

/** Checks one target and takes at most one step for it. */
export async function superviseTarget(
  services: AppServices,
  snapshot: TargetSnapshot,
  thresholds: SupervisorThresholds,
  protections: SupervisorProtectionValues = ALL_PROTECTIONS_ON,
): Promise<StepTaken | null> {
  const state = supervisorOf(services);
  const now = services.now();
  const row = await ensureTarget(services, snapshot);
  const mechanical = mechanicalSignal(snapshot, thresholds, now.getTime(), state.rules, protections);
  const judgment = mechanical === null ? await judged(services, snapshot, thresholds, protections) : null;
  const signal = mechanical ?? judgment?.signal ?? null;
  const targets = supervisorDb(services.db);
  const decision = decide(
    { lastAction: row.last_action, lastActionAt: row.last_action_at?.getTime() ?? null },
    signal !== null,
    now.getTime(),
    thresholds,
    state.rules,
  );
  if (decision.kind === 'clear') {
    // A pause (or a hand-over) holds until its item is dealt with, even though the agent stopped showing trouble.
    if (row.last_action !== null && !(await holdOpen(services, row))) {
      await targets
        .updateTable('supervisor_targets')
        .set({
          signal: null,
          last_action: null,
          last_action_at: null,
          health: 'green',
          hold_attention_id: null,
          updated_at: now,
        })
        .where('target_key', '=', snapshot.key)
        .execute();
    }
    return null;
  }
  if (decision.kind === 'wait' || signal === null) {
    if (signal !== null && row.signal !== signal.kind) {
      await targets
        .updateTable('supervisor_targets')
        .set({ signal: signal.kind, updated_at: now })
        .where('target_key', '=', snapshot.key)
        .execute();
    }
    return null;
  }

  const eventId = randomUUID();
  const name = snapshot.title === '' ? 'A session' : snapshot.title;
  // The engine's own background agents at work: a rung that would stop the turn (and them) goes to the person.
  const background = (snapshot.backgroundSince ?? null) !== null;
  // Spend alone never stops a reply (./ladder.ts › `rungForSignal`), nor does a rung while background agents work.
  const first = rungWithBackground(rungForSignal(decision.action, signal.kind), background);
  const forSpend = rungForSignal(decision.action, signal.kind) !== decision.action;
  const evidence =
    first === decision.action
      ? signal.evidence
      : forSpend
        ? `${signal.evidence}; not stopped: spending is your call, so it keeps running until you look`
        : `${signal.evidence}; not stopped, because its background agents are still at work`;
  const filed = await fileItem(services.db, services, snapshot.owner, {
    kind: 'supervisor',
    dedupeKey: `supervisor:${eventId}`,
    projectId: snapshot.projectId,
    source: sourceOf(snapshot),
    title: `${name}: ${evidence}`,
    partId: null,
    urgency: first === 'pause' || first === 'reassign' ? 'high' : 'normal',
    push: first === 'pause' || first === 'reassign',
  });
  const action = await act(
    state.effects,
    first,
    { snapshot, eventId, evidence, attentionId: filed.id },
    background,
    signal.kind,
  );
  const health = healthOf(action.kind);
  await targets
    .updateTable('supervisor_targets')
    .set({ signal: signal.kind, last_action: action.kind, last_action_at: now, health, updated_at: now })
    .where('target_key', '=', snapshot.key)
    .execute();
  await targets
    .insertInto('supervisor_events')
    .values({
      id: eventId,
      target_key: snapshot.key,
      user_id: snapshot.owner.userId,
      org_id: snapshot.owner.orgId,
      project_id: snapshot.projectId,
      session_id: snapshot.sessionId,
      signal: JSON.stringify(signal),
      action: JSON.stringify(action),
      health,
      ledger: JSON.stringify(judgment?.ledger ?? null),
      attention_id: filed.id,
      at: now,
    })
    .execute();
  return { key: snapshot.key, signal, action };
}

/** One pass over every watched target (or one session's, on an event). */
export async function supervise(services: AppServices, only?: { readonly sessionId: string }): Promise<PassReport> {
  const cache = new Map<string, Promise<SupervisorThresholds>>();
  const thresholdsOf = (orgId: string | null, projectId: string) => {
    const key = `${orgId ?? ''}:${projectId}`;
    let hit = cache.get(key);
    if (hit === undefined) {
      hit = thresholdsFor(services.db, orgId, projectId).then((layers) => layers.effective);
      cache.set(key, hit);
    }
    return hit;
  };
  const protectionCache = new Map<string, Promise<SupervisorProtectionValues>>();
  const protectionsOf = (orgId: string | null, projectId: string) => {
    const key = `${orgId ?? ''}:${projectId}`;
    let hit = protectionCache.get(key);
    if (hit === undefined) {
      hit = protectionsFor(services.db, orgId, projectId).then((layers) => layers.effective);
      protectionCache.set(key, hit);
    }
    return hit;
  };
  const steps: StepTaken[] = [];
  let watched = 0;
  const visit = async (snapshot: () => Promise<TargetSnapshot>, orgId: string | null, projectId: string) => {
    // A turn of the event loop between targets: the driver is synchronous, so a pass is otherwise one block.
    await yieldToEventLoop();
    const thresholds = await thresholdsOf(orgId, projectId);
    const target = await snapshot();
    const project = await protectionsOf(orgId, projectId);
    // A chat's own switches over the project's (./protections.ts): a chat that turned a watch off is not watched for it.
    const protections =
      target.sessionId === null
        ? project
        : { ...project, ...(await chatProtectionLayer(services.db, target.sessionId).catch(() => ({}))) };
    const step = await superviseTarget(services, target, thresholds, protections);
    watched += 1;
    if (step !== null) steps.push(step);
  };
  for (const row of await watchedSessions(services)) {
    if (only !== undefined && row.id !== only.sessionId) continue;
    try {
      await visit(
        async () => sessionSnapshot(services, row, await thresholdsOf(row.org_id, row.project_id)),
        row.org_id,
        row.project_id,
      );
    } catch (error) {
      services.log.warn({ err: error, sessionId: row.id }, 'supervisor: could not check a session');
    }
  }
  if (only === undefined) {
    for (const snapshot of await queuedSnapshots(services)) {
      try {
        await visit(() => Promise.resolve(snapshot), snapshot.owner.orgId, snapshot.projectId);
      } catch (error) {
        services.log.warn({ err: error, target: snapshot.key }, 'supervisor: could not check a queued run');
      }
    }
  }
  return { watched, steps };
}
