/**
 * The chat's agent moves its own chat between lanes (agent-runtime's tools/own-lane; 2026-12-11):
 *
 *  - `work_in_own_lane`: a lane of its own, the same as the person's (./own-lane.ts);
 *  - `join_lane`: another open lane of the project (another chat's): it works in that worktree beside it, leaving any
 *    lane it is in now;
 *  - `leave_lane`: back to the project folder; the lane's committed work stays on its branch.
 *
 * Same refusals as the person's: a worker (its lane comes from start_subagent's `lane`), a chat that runs on another
 * machine or the person's own. A reply's tools are fixed when it starts, so the move holds from the next reply, queued
 * now through the work queue (../work-queue/turns.ts): it starts once this one has ended, as the person, in the chat.
 */
import type { AgentSession, LedgerContext } from '@cuckcode/agent-runtime';
import type { OwnLaneAccess, OwnLaneAnswer } from '@cuckcode/agent-runtime/tools';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { openForCode, type OpenProject } from '../code/workspace.ts';
import { agentNameOf } from '../lanes/session-tools.ts';
import { OPEN_STATUSES, type CuckLane } from '../lanes/store.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { workQueueOf } from '../work-queue/state.ts';
import { onWorkerLease } from './hosting.ts';
import { openOwnLane } from './own-lane.ts';
import { sessionsDb } from './store.ts';

/** How the reply that continues in the lane starts (the person and the model both read it). */
export const CONTINUE_IN_LANE = 'Continue in your own lane';

export const continueInLaneInput = (branch: string, base: string, reason: string): string =>
  `${CONTINUE_IN_LANE} (branch ${branch}, from ${base}): this reply works in its worktree, apart from the shared ` +
  `project folder. You moved here because: ${reason}. Pick up the work where the last reply left it; your committed ` +
  `work goes back to ${base} by itself once it merges cleanly.`;

const NEXT = 'Make no more changes in this reply: end it with a short note. Your next reply starts by itself there.';

type Answer = { readonly ok: true; readonly value: OwnLaneAnswer } | { readonly ok: false; readonly reason: string };
interface Opened {
  readonly project: OpenProject;
  readonly ledger: LedgerContext;
}

/**
 * Queues the chat's next reply, started as the person once the running one has ended (once per move: the dedupe key
 * names it): how a move that changes a reply's tools (a lane, a project to work in: ./working-project.ts) carries on.
 */
export async function queueNextReply(
  services: AppServices,
  principal: Principal,
  session: Pick<AgentSession, 'id' | 'projectId'>,
  ledger: LedgerContext,
  input: string,
  key: string,
): Promise<void> {
  if (!moduleRuns(services, 'work-queue')) return;
  const state = workQueueOf(services);
  await state.queue.enqueue({
    owner: { userId: principal.userId, orgId: principal.org?.id ?? null },
    projectId: session.projectId,
    work: { kind: 'turn', sessionId: session.id, input },
    ledger,
    budget: { maxCostUsd: null, maxWallMs: null },
    priority: 1,
    dedupeKey: key,
  });
  void state.runner?.tick();
}

export function ownLaneAccess(services: AppServices, principal: Principal): OwnLaneAccess {
  const tenant = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const isMine = (lane: CuckLane, session: AgentSession) =>
    lane.workers.some((worker) => worker.kind !== 'person' && worker.id === session.id);

  /** The chat's project and ledger, or why this chat may not move between lanes. */
  async function opened(session: AgentSession): Promise<Opened | { readonly refused: string }> {
    if (session.parentId !== null)
      return {
        refused:
          'a worker does not move its chat: its own lane comes from start_subagent’s `lane` when its parent starts it',
      };
    if (!moduleRuns(services, 'lanes')) return { refused: 'lanes do not run on this server' };
    const row = await withTenant(services.db, tenant, (db) =>
      sessionsDb(db)
        .selectFrom('agent_sessions')
        .select(['runs_on', 'tool_host', 'ledger'])
        .where('id', '=', session.id)
        .executeTakeFirst(),
    );
    if (row === undefined) return { refused: 'this chat was not found' };
    if (row.runs_on !== null || row.tool_host === 'client' || onWorkerLease(services, principal, session.id))
      return { refused: 'this chat runs on another machine, so it works where it is placed: no lane here' };
    const project = await withTenant(services.db, tenant, (db) =>
      openForCode(db, services, principal, session.projectId, 'work'),
    );
    const ledger = (typeof row.ledger === 'string' ? JSON.parse(row.ledger) : row.ledger) as LedgerContext;
    return { project, ledger };
  }

  const continueAfter = (session: AgentSession, ledger: LedgerContext, input: string, key: string) =>
    queueNextReply(services, principal, session, ledger, input, key);

  /** Takes the chat out of `lane`'s workers. */
  async function leaveLane(project: OpenProject, lane: CuckLane, session: AgentSession): Promise<void> {
    const { lanes } = await laneWorkspacesOf(services).lanes(project);
    await lanes.update(lane.id, (current) => ({
      ...current,
      workers: current.workers.filter((worker) => worker.kind === 'person' || worker.id !== session.id),
    }));
  }

  return {
    async open(session, reason): Promise<Answer> {
      const place = await opened(session);
      if ('refused' in place) return { ok: false, reason: place.refused };
      const { ceilingOf } = await import('./service.ts');
      const made = await openOwnLane(services, principal, session, place.project, {
        mode: ceilingOf(principal).max,
        asked: 'self',
      });
      if ('skipped' in made) return { ok: false, reason: `no lane was made: ${made.skipped}` };
      const { lane } = made;
      await continueAfter(
        session,
        place.ledger,
        continueInLaneInput(lane.branch, lane.base, reason),
        `own-lane:${lane.id}:${session.id}`,
      );
      return { ok: true, value: { branch: lane.branch, base: lane.base, opened: made.opened, next: NEXT } };
    },

    async join(session, laneId, reason): Promise<Answer> {
      const place = await opened(session);
      if ('refused' in place) return { ok: false, reason: place.refused };
      const workspaces = laneWorkspacesOf(services);
      const { lanes } = await workspaces.lanes(place.project);
      const target = await lanes.get(laneId).catch(() => null);
      if (target?.projectId !== place.project.id || !OPEN_STATUSES.has(target.status))
        return { ok: false, reason: `this project has no open lane ${laneId}: list_lanes shows them` };
      if (target.tree.machineId !== null || target.treeRemoved)
        return { ok: false, reason: 'that lane’s tree is on another machine or gone: it cannot be joined from here' };
      if (isMine(target, session))
        return { ok: true, value: { branch: target.branch, base: target.base, opened: false, next: NEXT } };
      const current = await workspaces.laneOfSession(place.project.id, session.id);
      if (current !== null) await leaveLane(place.project, current, session);
      await lanes.update(target.id, (lane) => ({
        ...lane,
        workers: [...lane.workers, { kind: 'session', id: session.id, name: agentNameOf(session) }],
      }));
      await continueAfter(
        session,
        place.ledger,
        `Continue in lane ${target.branch} (joined: ${reason}). This reply works in that lane's worktree, beside the ` +
          `chat already there; coordinate through the room. Its work goes back to ${target.base} once it merges cleanly.`,
        `join-lane:${target.id}:${session.id}:${String(Date.now())}`,
      );
      return { ok: true, value: { branch: target.branch, base: target.base, opened: true, next: NEXT } };
    },

    async leave(session, reason): Promise<Answer> {
      const place = await opened(session);
      if ('refused' in place) return { ok: false, reason: place.refused };
      const current = await laneWorkspacesOf(services).laneOfSession(place.project.id, session.id);
      if (current === null) return { ok: false, reason: 'this chat already works in the project folder, in no lane' };
      await leaveLane(place.project, current, session);
      await continueAfter(
        session,
        place.ledger,
        `Continue in the project folder (you left lane ${current.branch}: ${reason}). Its committed work stays on that ` +
          'branch until it merges back or the person discards it.',
        `leave-lane:${current.id}:${session.id}:${String(Date.now())}`,
      );
      return { ok: true, value: { branch: current.branch, base: current.base, opened: false, next: NEXT } };
    },
  };
}
