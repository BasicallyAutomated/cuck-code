/**
 * Cost per feature (A4b.11; DESIGN § AI spend per feature and person › Cost per feature, Machine time beside model
 * spend): READ-ONLY over the ledger (server/features/ledger) and the fleet's job history
 * (server/core/fleet-minutes.ts).
 *
 *  - A ledger row belongs to its session (`session_id`: a subagent's and a reviewer check's row carries its parent
 *    session's), and a session to its feature: the task it was started for (`agent_sessions.task_id`, else a task
 *    named on any of its rows). Sessions with no task are one feature per project, `taskId: null`.
 *  - A feature's figures are aggregated from the RAW rows of all its sessions (not added up from the session lines),
 *    so "a feature equals the sum of its sessions" is a real check, not the same addition twice.
 *  - Dollars are the priced calls; unpriced calls are counted beside them and never as $0. Machine time is the fleet
 *    history's minutes in the month, per session that ran a job; in dollars only at the organisation's own rate.
 *  - A manager (`org.manage`) reads the organisation; anyone else only their own sessions and calls.
 */
import type { Kysely } from 'kysely';
import type {
  CostReport,
  CostReportQuery,
  FeatureCost,
  SessionCost,
  SpendFigures,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { validation } from '../../core/errors.ts';
import { fleetMinutesDb, machineRateOf, overlapMinutes, periodBounds, roundMinutes } from '../../core/fleet-minutes.ts';
import { MANAGE_PERMISSION } from '../accounts/context.ts';
import { projectsDb } from '../code/projects-repo.ts';
import { ledgerDb } from '../ledger/repo.ts';
import { sessionsDb } from '../sessions/store.ts';

export interface CostRules {
  /** A session's task from `agent_sessions.task_id` first (a mutant reads only the rows' own `task_id`). */
  readonly taskFromSession: boolean;
  /** A feature's calls are every row of its sessions (a mutant takes only rows whose own `task_id` names it). */
  readonly featureFromSessions: boolean;
}

export const COST_RULES: CostRules = { taskFromSession: true, featureFromSessions: true };

interface Call {
  readonly sessionId: string | null;
  readonly taskId: string | null;
  readonly projectId: string | null;
  readonly userId: string;
  readonly costUsd: number | null;
}

export function figures(calls: readonly Call[], minutes: number, rate: number | null): SpendFigures {
  const priced = calls.filter((call) => call.costUsd !== null);
  const machineMinutes = roundMinutes(minutes);
  return {
    calls: calls.length,
    costUsd:
      priced.length === 0 ? null : Math.round(priced.reduce((sum, call) => sum + (call.costUsd ?? 0), 0) * 1e6) / 1e6,
    unpricedCalls: calls.length - priced.length,
    machineMinutes,
    machineCostUsd: rate === null ? null : Math.round((machineMinutes / 60) * rate * 1e4) / 1e4,
  };
}

export async function costReport(
  db: Kysely<CoreTables>,
  principal: Principal,
  query: CostReportQuery,
  now: Date,
  rules: CostRules = COST_RULES,
): Promise<CostReport> {
  const org = principal.org;
  if (org === null) throw validation('Pick an organisation first.');
  const manager = org.permissions.has(MANAGE_PERMISSION);
  const { start, end, period } = periodBounds(query.period, now);
  let rowsQuery = ledgerDb(db)
    .selectFrom('ai_ledger')
    .select(['session_id', 'task_id', 'project_id', 'user_id', 'cost_usd'])
    .where('org_id', '=', org.id)
    .where('created_at', '>=', start)
    .where('created_at', '<', end);
  if (!manager) rowsQuery = rowsQuery.where('user_id', '=', principal.userId);
  if (query.projectId !== undefined) rowsQuery = rowsQuery.where('project_id', '=', query.projectId);
  const calls: Call[] = (await rowsQuery.execute()).map((row) => ({
    sessionId: row.session_id,
    taskId: row.task_id,
    projectId: row.project_id,
    userId: row.user_id,
    costUsd: row.cost_usd === null ? null : Number(row.cost_usd),
  }));
  const sessionIds = [...new Set(calls.map((call) => call.sessionId).filter((id): id is string => id !== null))];
  const runs = await fleetMinutesDb(db)
    .selectFrom('fleet_job_runs')
    .select(['session_id', 'admitted_at', 'seen_at', 'ended_at', 'project_id'])
    .where('org_id', '=', org.id)
    .where('admitted_at', '<', end)
    .where((eb) => eb.or([eb('ended_at', 'is', null), eb('ended_at', '>', start)]))
    .execute();
  const minutesOf = (run: (typeof runs)[number]) =>
    overlapMinutes(run.admitted_at, run.ended_at ?? run.seen_at, start, end);
  const sessionMinutes = new Map<string, number>();
  let outsideMinutes = 0;
  for (const run of runs) {
    if (run.session_id === null) {
      if (manager && (query.projectId === undefined || run.project_id === query.projectId))
        outsideMinutes += minutesOf(run);
      continue;
    }
    sessionMinutes.set(run.session_id, (sessionMinutes.get(run.session_id) ?? 0) + minutesOf(run));
  }
  for (const id of sessionMinutes.keys()) if (!sessionIds.includes(id)) sessionIds.push(id);
  const sessions =
    sessionIds.length === 0
      ? []
      : await sessionsDb(db)
          .selectFrom('agent_sessions')
          .select(['id', 'title', 'user_id', 'project_id', 'task_id'])
          .where('id', 'in', sessionIds)
          .where('org_id', '=', org.id)
          .execute();
  const visible = sessions.filter(
    (session) =>
      (manager || session.user_id === principal.userId) &&
      (query.projectId === undefined || session.project_id === query.projectId),
  );
  const rate = await machineRateOf(db, org.id);
  const taskOf = new Map<string, string | null>();
  for (const session of visible) {
    const fromRows = calls.find((call) => call.sessionId === session.id && call.taskId !== null)?.taskId ?? null;
    taskOf.set(session.id, rules.taskFromSession ? (session.task_id ?? fromRows) : fromRows);
  }
  const groups = new Map<string, { taskId: string | null; projectId: string; sessions: typeof visible }>();
  for (const session of visible) {
    const taskId = taskOf.get(session.id) ?? null;
    const key = `${taskId ?? ''}\0${taskId === null ? session.project_id : ''}`;
    const group = groups.get(key) ?? { taskId, projectId: session.project_id, sessions: [] };
    group.sessions.push(session);
    groups.set(key, group);
  }
  const features: FeatureCost[] = [...groups.values()].map((group) => {
    const members = new Set(group.sessions.map((session) => session.id));
    // The feature's own aggregation over the raw rows of its sessions (never the session lines added up).
    const featureCalls = calls.filter((call) =>
      rules.featureFromSessions || group.taskId === null
        ? call.sessionId !== null && members.has(call.sessionId)
        : call.taskId === group.taskId,
    );
    const sessionLines: SessionCost[] = group.sessions
      .map((session) => ({
        sessionId: session.id,
        title: session.title,
        userId: session.user_id,
        ...figures(
          calls.filter((call) => call.sessionId === session.id),
          sessionMinutes.get(session.id) ?? 0,
          rate,
        ),
      }))
      .sort((a, b) => (b.costUsd ?? 0) - (a.costUsd ?? 0) || a.title.localeCompare(b.title));
    const minutes = group.sessions.reduce((sum, session) => sum + (sessionMinutes.get(session.id) ?? 0), 0);
    return {
      taskId: group.taskId,
      projectId: group.projectId,
      ...figures(featureCalls, minutes, rate),
      sessions: sessionLines,
    };
  });
  const shown = new Set(visible.map((session) => session.id));
  let outside = calls.filter((call) => call.sessionId === null || !shown.has(call.sessionId));
  // A deleted project's sessions are gone but its ledger rows stay: one line per such project, under its last name.
  const outsideProjects = [...new Set(outside.map((call) => call.projectId).filter((id): id is string => id !== null))];
  if (outsideProjects.length > 0) {
    const gone = await projectsDb(db)
      .selectFrom('code_deleted_projects')
      .select(['id', 'name'])
      .where('id', 'in', outsideProjects)
      .execute();
    const names = new Map(gone.map((row) => [row.id, row.name]));
    for (const [projectId, name] of names) {
      const own = outside.filter((call) => call.projectId === projectId);
      features.push({
        taskId: null,
        projectId,
        deletedProject: { name },
        ...figures(own, 0, rate),
        sessions: [],
      });
    }
    outside = outside.filter((call) => call.projectId === null || !names.has(call.projectId));
  }
  features.sort((a, b) => (b.costUsd ?? 0) - (a.costUsd ?? 0) || b.machineMinutes - a.machineMinutes);
  return {
    period,
    features,
    outsideSessions: figures(
      manager ? outside : outside.filter((call) => call.sessionId === null),
      outsideMinutes,
      rate,
    ),
    machineRateUsdPerHour: rate,
  };
}
