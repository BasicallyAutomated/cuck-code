/**
 * What the supervisor looks at, read in SYSTEM scope on purpose: it watches every person's running agents, the way
 * the queue's sweep settles every person's runs. It reads the sessions module's tables (sessions, turns, their saved
 * events, pending prompts), the queue's runs and the ledger's rows, and writes none of them. Each target becomes a
 * pure `TargetSnapshot` that ./checks.ts judges.
 */
import { stableKey, type Mode, type SupervisorSignal } from '@cuckcode/agent-runtime';
import { sql, type ExpressionBuilder } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { yieldToEventLoop } from '../../core/jobs/yield.ts';
import type { AppServices } from '../../core/module.ts';
import { ledgerDb } from '../ledger/repo.ts';
import { liveTurnsOf } from '../sessions/live.ts';
import type { SessionTables } from '../sessions/store.ts';
import { goalUnder } from '../sessions/system-notes.ts';
import { workQueueDb } from '../work-queue/repo.ts';
import { workQueueOf } from '../work-queue/state.ts';
import { waitsForSession } from '../work-queue/waits.ts';
import type { TargetSnapshot, ToolStepSeen } from './checks.ts';
import { PROGRESS_TOOLS, type SupervisorThresholds } from './rules.ts';

const MINUTE = 60_000;
/** How long an in-flight call that names no timeout may run before the stall check counts it again (a command's own limit). */
const UNNAMED_TOOL_TIMEOUT_MS = 10 * MINUTE;
const MAX_TARGETS = 500;

interface ToolEvent {
  readonly type?: string;
  readonly step?: {
    readonly kind?: string;
    readonly call?: { readonly name?: string; readonly input?: unknown };
    readonly outcome?: { readonly ok?: boolean; readonly message?: string };
    readonly by?: string;
    readonly inputKey?: string;
  };
}

const sessions = (services: AppServices) => services.db.$extendTables<SessionTables>();
type EventsBuilder = ExpressionBuilder<CoreTables & SessionTables, 'agent_turn_events'>;

// The events are text (a replay equals the stream byte for byte): SQLite's JSON operators read it as it is.
const eventType = sql<string>`(event ->> 'type')`;
const stepKind = sql<string>`(event -> 'step' ->> 'kind')`;
const callName = sql<string>`(event -> 'step' -> 'call' ->> 'name')`;
const stepBy = sql<string | null>`(event -> 'step' ->> 'by')`;

interface SessionRow {
  readonly id: string;
  readonly user_id: string;
  readonly org_id: string | null;
  readonly project_id: string;
  readonly parent_id: string | null;
  readonly title: string;
  readonly status: string;
  /** Absent: not read (a caller that builds the row itself); the snapshot's mode is then unknown. */
  readonly mode?: Mode;
}

/** Sessions to watch: running or waiting ones, and any with a permission prompt still pending. */
export async function watchedSessions(services: AppServices): Promise<readonly SessionRow[]> {
  const db = sessions(services);
  return db
    .selectFrom('agent_sessions as s')
    .select(['s.id', 's.user_id', 's.org_id', 's.project_id', 's.parent_id', 's.title', 's.status', 's.mode'])
    .where((eb) =>
      eb.or([
        eb('s.status', 'in', ['running', 'waiting']),
        eb.exists(
          eb
            .selectFrom('agent_pending as p')
            .select('p.id')
            .whereRef('p.session_id', '=', 's.id')
            .where('p.status', '=', 'pending')
            .where('p.kind', '=', 'permission'),
        ),
      ]),
    )
    .orderBy('s.updated_at')
    .limit(MAX_TARGETS)
    .execute();
}

/**
 * The turn the session runs now. A running turn's checks read ITS events only (2026-11-29, one session: it held
 * 1,715 turns read in from a Claude Code transcript and earlier turns of its own, the loop window read the session's
 * last 30 steps whatever turn made them, and a turn that made no Edit call at all was called looping on "the same Edit
 * call 5 times", then stopped). Its events are those under its reply's run key (`run_key`): this process's live turn
 * of the session, else the saved `turn.started` naming it; failing both, the session's events since it began.
 */
interface RunningTurn {
  /** The reply its events are saved under, or null when neither the live turns nor its saved start name one. */
  readonly runKey: string | null;
  readonly startedAt: Date;
  /** What it was asked (its saved record's input), or null before it is saved. */
  readonly input: string | null;
}

/**
 * The run whose saved `turn.started` names `turnId`, or null. A run is one reply of one turn, saved from its start, so
 * this reads the session's run keys (one index seek each, a skip scan) and each run's first `turn.started` (by its key,
 * in seq order): a few rows per run, never the session's whole history (2026-12-01: that scan, every saved event read
 * as JSON, held the loop 0.1–0.8 s on each minute's pass over a session of 1.2M events).
 */
async function startedRunKey(services: AppServices, sessionId: string, turnId: string): Promise<string | null> {
  const db = sessions(services);
  for (let after = ''; ;) {
    const run = await db
      .selectFrom('agent_turn_events')
      .select('run_key')
      .where('session_id', '=', sessionId)
      .where('run_key', '>', after)
      .orderBy('run_key')
      .limit(1)
      .executeTakeFirst();
    if (run === undefined) return null;
    after = run.run_key;
    const started = await db
      .selectFrom('agent_turn_events')
      .select(sql<string | null>`(event ->> 'turnId')`.as('turn_id'))
      .where('run_key', '=', run.run_key)
      // The type as the text starts (../sessions/sweep.ts reads it so too): no JSON read of the run's other events.
      .where('event', 'like', '{"type":"turn.started"%')
      .orderBy('seq')
      .limit(1)
      .executeTakeFirst();
    if (started?.turn_id === turnId) return run.run_key;
  }
}

async function runningTurnOf(services: AppServices, sessionId: string): Promise<RunningTurn | null> {
  const db = sessions(services);
  const live = liveTurnsOf(services).running(sessionId);
  const row = await db
    .selectFrom('agent_turns')
    .select(['id', 'started_at', 'turn'])
    .where('session_id', '=', sessionId)
    .where('status', '=', 'running')
    .where('rewound_at', 'is', null)
    .orderBy('started_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (live === null && row === undefined) return null;
  let runKey = live;
  if (runKey === null && row !== undefined) runKey = await startedRunKey(services, sessionId, row.id);
  let startedAt = row?.started_at ?? null;
  if (startedAt === null && runKey !== null) {
    const first = await db
      .selectFrom('agent_turn_events')
      .select(sql<Date | string | null>`min(created_at)`.as('at'))
      .where('run_key', '=', runKey)
      .executeTakeFirst();
    startedAt = first?.at === null || first?.at === undefined ? null : new Date(first.at);
  }
  // The saved turn is JSON (SQLite answers it as text, the old hosted database as an object).
  const saved: unknown = row === undefined ? null : typeof row.turn === 'string' ? JSON.parse(row.turn) : row.turn;
  const input = (saved as { readonly input?: unknown } | null)?.input;
  return {
    runKey,
    startedAt: startedAt ?? services.now(),
    input: typeof input === 'string' && input !== '' ? input : null,
  };
}

/** One session's snapshot under `thresholds`. */
export async function sessionSnapshot(
  services: AppServices,
  row: SessionRow,
  thresholds: SupervisorThresholds,
): Promise<TargetSnapshot> {
  const db = sessions(services);
  const now = services.now().getTime();
  const windowStart = new Date(now - thresholds.burnWindowMinutes * MINUTE);
  const running = await runningTurnOf(services, row.id);
  // The running turn's own events. Null: no turn runs, so no step is its; the last event and the burn are the session's.
  const inTurn =
    running === null
      ? null
      : (eb: EventsBuilder) =>
          running.runKey !== null ? eb('run_key', '=', running.runKey) : eb('created_at', '>=', running.startedAt);

  // Each read of the saved events below gives the event loop a turn first: a long running turn's events are many, and
  // the driver is synchronous, so without one the whole snapshot held the loop as one block (2026-12-01).
  const latest = async (): Promise<Date | null> => {
    await yieldToEventLoop();
    let query = db
      .selectFrom('agent_turn_events')
      .select(sql<Date | string | null>`max(created_at)`.as('at'))
      .where('session_id', '=', row.id);
    if (inTurn !== null) query = query.where(inTurn);
    // An aggregate has no declared type: SQLite answers the ISO text it stored, the old hosted database a Date.
    const at = (await query.executeTakeFirst())?.at ?? null;
    return at === null ? null : new Date(at);
  };
  const lastTurn = await db
    .selectFrom('agent_turns')
    .select(['started_at', 'turn'])
    .where('session_id', '=', row.id)
    .orderBy('started_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  const lastEventAt = (await latest()) ?? running?.startedAt ?? lastTurn?.started_at ?? null;

  // The loop window: the running turn's own latest steps, the agent's and its engine's subagents' read apart, so a
  // flood of one never pushes the other's repeats out of the window (./checks.ts decides which of them count).
  const steps = async (subagents: boolean): Promise<readonly (ToolStepSeen & { readonly seq: number })[]> => {
    if (inTurn === null) return [];
    await yieldToEventLoop();
    const rows = await db
      .selectFrom('agent_turn_events')
      .select(['event', 'created_at', 'seq'])
      .where('session_id', '=', row.id)
      .where(inTurn)
      .where(eventType, '=', 'step')
      .where(stepKind, '=', 'tool')
      .where(stepBy, subagents ? 'is not' : 'is', null)
      .orderBy('created_at', 'desc')
      .orderBy('seq', 'desc')
      .limit(thresholds.loopWindowSteps)
      .execute();
    return rows.map((event) => {
      const parsed = JSON.parse(event.event) as ToolEvent;
      const step = parsed.step;
      const outcome = step?.outcome;
      return {
        name: step?.call?.name ?? '',
        // An outside engine's step holds only a summary of its input (an Edit's file): its digest names the call.
        key: step?.inputKey ?? stableKey(step?.call?.input ?? null),
        error: outcome?.ok === false ? (outcome.message ?? 'failed') : null,
        by: step?.by ?? null,
        at: event.created_at.getTime(),
        seq: event.seq,
      };
    });
  };
  const toolSteps: ToolStepSeen[] = [...(await steps(false)), ...(await steps(true))]
    .sort((a, b) => a.at - b.at || a.seq - b.seq)
    .map(({ seq: _seq, ...step }) => step);

  // The burn window, from the running turn's start when that is later: what an earlier turn spent is not this turn's,
  // and what an earlier turn changed is not this turn's progress.
  const spendSince =
    running !== null && running.startedAt.getTime() > windowStart.getTime() ? running.startedAt : windowStart;
  // Whether there was any (1) or none (0), not how much: the burn check asks only that, and a count read every matching
  // event of a long session as JSON on each pass (2026-12-01: 0.7 s of a held loop a minute, for all-time progress).
  // In Plan mode writing files is off, so reading, searching and the plan ARE the work: any tool step is progress
  // (2026-12-20, "Security Cam Upgrade": a Plan-mode feasibility question read code for 12 minutes and was restarted
  // for "no change, test or message"). A Plan-mode reply repeating itself is still the loop check's.
  const planning = row.mode === 'plan';
  const progress = async (since: Date | null, scope: typeof inTurn) => {
    await yieldToEventLoop();
    let query = db
      .selectFrom('agent_turn_events')
      .select(sql<number>`1`.as('n'))
      .where('session_id', '=', row.id)
      .where((eb) =>
        eb.or([
          eb(eventType, '=', 'text.delta'),
          planning
            ? eb.and([eb(eventType, '=', 'step'), eb(stepKind, '=', 'tool')])
            : eb.and([eb(eventType, '=', 'step'), eb(stepKind, '=', 'tool'), eb(callName, 'in', [...PROGRESS_TOOLS])]),
        ]),
      );
    if (scope !== null) query = query.where(scope);
    if (since !== null) query = query.where('created_at', '>=', since);
    return (await query.limit(1).executeTakeFirst()) === undefined ? 0 : 1;
  };

  const prompts = await db
    .selectFrom('agent_pending')
    .select(['id', 'created_at', 'decided_at', 'status'])
    .where('session_id', '=', row.id)
    .where('kind', '=', 'permission')
    .where('status', '=', 'pending')
    .execute();

  const ledger = ledgerDb(services.db);
  const spent = await ledger
    .selectFrom('ai_ledger')
    .select(sql<string | null>`sum(cost_usd)`.as('usd'))
    .where('session_id', '=', row.id)
    .where('created_at', '>=', spendSince)
    .executeTakeFirst();
  const model = await ledger
    .selectFrom('ai_ledger')
    .select(['model_id', 'tier'])
    .where('session_id', '=', row.id)
    .where('model_id', 'is not', null)
    .orderBy('created_at', 'desc')
    .limit(1)
    .executeTakeFirst();

  const target: SupervisorSignal['target'] =
    row.parent_id === null
      ? { kind: 'session', sessionId: row.id }
      : { kind: 'subagent', sessionId: row.parent_id, subagentId: row.id };
  const inFlight = liveTurnsOf(services).toolInFlight(row.id);
  const input = (lastTurn?.turn as { readonly input?: unknown } | undefined)?.input;
  return {
    key: row.parent_id === null ? `session:${row.id}` : `subagent:${row.id}`,
    target,
    owner: { userId: row.user_id, orgId: row.org_id },
    projectId: row.project_id,
    sessionId: row.id,
    title: row.title,
    // The person's goal: never a check of the supervisor's own restated as the goal (../sessions/system-notes.ts).
    goal: goalUnder(running?.input ?? (typeof input === 'string' ? input : '')) || row.title,
    running: row.status === 'running' || row.status === 'waiting',
    mode: row.mode ?? null,
    turnStartedAt: running === null ? null : running.startedAt.getTime(),
    lastEventAt: lastEventAt === null ? null : lastEventAt.getTime(),
    // A subagent's cards and edit reviews wait under its root session (where the person answers them).
    waitingOnPerson:
      liveTurnsOf(services).waitsOnPerson(row.id) ||
      (row.parent_id !== null && liveTurnsOf(services).waitsOnPerson(row.parent_id)),
    backgroundSince:
      liveTurnsOf(services).backgroundSince(row.id) ??
      (row.parent_id === null ? null : liveTurnsOf(services).backgroundSince(row.parent_id)),
    toolRunningSince: inFlight?.since ?? null,
    toolTimeoutMs: inFlight === null ? null : (inFlight.timeoutMs ?? UNNAMED_TOOL_TIMEOUT_MS),
    toolSteps,
    prompts: prompts.map((prompt) => ({
      id: prompt.id,
      askedAt: prompt.created_at.getTime(),
      decidedAt: prompt.decided_at === null ? null : prompt.decided_at.getTime(),
    })),
    windowSpendUsd: Number(spent?.usd ?? 0),
    spendSince: spendSince.getTime(),
    progressInWindow: await progress(spendSince, inTurn),
    // Only the burn check's mutant reads it (./rules.ts › burnProgressInWindow): every turn's, all the session's history.
    progressAllTime: await progress(null, null),
    queuedSince: null,
    modelId: model?.model_id ?? null,
    tier: model?.tier ?? null,
  };
}

/**
 * Queued runs not started yet (the queue-stuck check), each as its own target. A turn waiting for its session to end
 * the reply it is answering is not stuck: the queue holds it back on purpose (../work-queue/waits.ts), so it is no
 * target while it waits (a nudge queued behind a long turn would otherwise climb the ladder to a pause, and the pause
 * stops that session's live turn).
 */
export async function queuedSnapshots(services: AppServices): Promise<readonly TargetSnapshot[]> {
  const rows = await workQueueDb(services.db)
    .selectFrom('work_runs')
    .select(['id', 'user_id', 'org_id', 'project_id', 'work', 'checkpoint', 'enqueued_at'])
    .where('state', 'in', ['queued', 'resumed'])
    .orderBy('enqueued_at')
    .limit(MAX_TARGETS)
    .execute();
  const answering = workQueueOf(services).answering();
  return rows.flatMap((row): TargetSnapshot[] => {
    if (waitsForSession(row, answering)) return [];
    const work = typeof row.work === 'string' ? (JSON.parse(row.work) as typeof row.work) : row.work;
    const target: SupervisorSignal['target'] =
      work.kind === 'automation_step'
        ? { kind: 'automation', automationRunId: work.automationRunId }
        : work.kind === 'subagent'
          ? { kind: 'subagent', sessionId: work.parentSessionId, subagentId: work.sessionId }
          : { kind: 'session', sessionId: work.sessionId };
    const snapshot: TargetSnapshot = {
      key: `run:${row.id}`,
      target,
      owner: { userId: row.user_id, orgId: row.org_id },
      projectId: row.project_id,
      sessionId: work.kind === 'automation_step' ? null : work.sessionId,
      title: work.kind,
      goal: work.kind === 'turn' ? goalUnder(work.input) || work.kind : work.kind,
      running: false,
      lastEventAt: null,
      toolSteps: [],
      prompts: [],
      windowSpendUsd: 0,
      progressInWindow: 0,
      progressAllTime: 0,
      queuedSince: row.enqueued_at.getTime(),
      modelId: null,
      tier: null,
    };
    return [snapshot];
  });
}
