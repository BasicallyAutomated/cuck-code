/**
 * A server session's side of lanes and agents talking (A2.21, A2.23), built by the session host
 * (server/features/sessions/service.ts) for each reply:
 *
 *  - the session JOINS the app's coordination directory (a name, its project, its lane, the person it works for), so
 *    another of the person's agents finds it with `list_agents` and a message reaches it;
 *  - its ports get `list_agents` / `send_message` (AGENTS: every session of the person in any of their projects,
 *    ../sessions/session-messages.ts) and `list_lanes` (LANES);
 *  - `boundary`: what arrived since its last step (peer messages, test results, "main moved"), rendered for the model
 *    (`renderForModel`: a peer's message in its untrusted envelope), and the messages kept for it while it was not
 *    running (../coordination/session-inbox.ts, also shown in its chat), handed over at the next step boundary
 *    (packages/agent-runtime/src/loop/boundary.ts). A round that ran a tool other than talking counts as progress
 *    and resets the chatter guard's count.
 *
 * A projectless chat (2026-11-30) joins the directory and gets the same AGENTS port and hand-over at its step boundaries, so it finds, messages
 * and is messaged by the person's other chats like any chat; it has no lanes and no project room (`projectless`).
 *
 * Nothing here opens a sandbox: the project's lanes are read only if this app opened them already (lane records live
 * in the app, so a project whose lanes were never opened has none), and `list_lanes` opens them when it is called.
 * `run_tests` and `commit_changes` stay off a session until it works IN a lane: its file tools edit the project's own
 * tree today (a session's tool host rooted on a lane tree is the session host's next step).
 */
import type { AgentSession, RuntimeOptions } from '@cuckcode/agent-runtime';
import type { RuntimePorts } from '@cuckcode/agent-runtime/ports';
import { AGENTS, LANES, MERGE, attachHostExtension, type LanesToolPort } from '@cuckcode/agent-runtime/tools';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { ROOM_TALK, roomSessionWiring } from '../coordination/room-session.ts';
import { renderForModel } from '../coordination/service.ts';
import { OPEN_STATUSES } from './store.ts';
import { mergeBackOf } from './merge-back.ts';
import { sessionMergePort } from './integrator/merge-port.ts';
import { LaneError } from './service.ts';
import { anySessionAgentsPort, handOverMessages } from '../sessions/session-messages.ts';
import { lanesToolPort } from './tool-ports.ts';
import { laneWorkspacesOf } from './workspace.ts';

export interface LaneSessionWiring {
  /** Attaches the session's tool extensions to `ports` (the object `createRuntime` gets). */
  attach(ports: RuntimePorts): void;
  readonly boundary: NonNullable<RuntimeOptions['boundary']>;
}

/** Tools that talk or look, not work: a round of only these is not progress for the chatter guard. */
const TALK = new Set(['list_agents', 'send_message', 'list_lanes']);

/** A directory name: the title's words, then the session id's first characters (unique among what a caller sees). */
export function agentNameOf(session: Pick<AgentSession, 'id' | 'title'>): string {
  const words = session.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const id = session.id
    .replace(/[^a-z0-9]/gi, '')
    .slice(0, 6)
    .toLowerCase();
  return `${words === '' ? 'session' : words}-${id}`;
}

/** The lane `sessionId` works on in a project whose lanes this app has open, or null. */
async function laneOf(services: AppServices, projectId: string, sessionId: string): Promise<string | null> {
  const opened = laneWorkspacesOf(services).opened(projectId);
  if (opened === undefined) return null;
  try {
    const lanes = await (await opened).store.listByProject(projectId);
    const mine = lanes.find(
      (lane) =>
        OPEN_STATUSES.has(lane.status) &&
        lane.workers.some((worker) => worker.kind === 'session' && worker.id === sessionId),
    );
    return mine?.id ?? null;
  } catch {
    return null;
  }
}

/**
 * `list_lanes` for the person: the project's lanes, opened (with the person's own access) when first asked; and
 * `mark_lane_ready`: the session's own lane into the merge queue (./merge-back.ts).
 */
function lazyLanes(services: AppServices, principal: Principal, projectId: string): LanesToolPort {
  const tenant = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const open = (need: 'read' | 'work', id: string) =>
    withTenant(services.db, tenant, (db) => openForCode(db, services, principal, id, need));
  return {
    async list(id) {
      const project = await open('read', id);
      return lanesToolPort((await laneWorkspacesOf(services).lanes(project)).lanes).list(id);
    },
    async markReady(sessionId) {
      const project = await open('work', projectId);
      const lane = await laneWorkspacesOf(services).laneOfSession(project.id, sessionId);
      if (lane === null)
        return {
          ok: false,
          reason: 'this session works in no lane (it works in the project folder), so there is nothing to merge back',
        };
      try {
        await mergeBackOf(services).markReady(project, lane.id);
      } catch (error) {
        if (error instanceof LaneError) return { ok: false, reason: error.message };
        throw error;
      }
      const listed = (
        await lanesToolPort((await laneWorkspacesOf(services).lanes(project)).lanes).list(project.id)
      ).find((candidate) => candidate.id === lane.id);
      return listed === undefined ? { ok: false, reason: 'the lane is gone' } : { ok: true, lane: listed };
    },
  };
}

export async function laneSessionWiring(
  services: AppServices,
  principal: Principal,
  session: Pick<AgentSession, 'id' | 'title' | 'projectId'>,
  /** A chat with no project: no lane, no lanes tool and no project room (it has no project). */
  options: { readonly projectless?: boolean } = {},
): Promise<LaneSessionWiring> {
  const projectless = options.projectless === true;
  const { coordination } = laneWorkspacesOf(services);
  coordination.register({
    sessionId: session.id,
    name: agentNameOf(session),
    projectId: session.projectId,
    laneId: projectless ? null : await laneOf(services, session.projectId, session.id),
    machineId: null,
    doingNow: coordination.agent(session.id)?.doingNow ?? null,
    personId: principal.userId,
  });
  const me = principal.displayName || principal.email;
  // The coordination room (A2.41): the session's project room and its organisation's.
  const room = projectless
    ? null
    : await roomSessionWiring(services, principal, session, agentNameOf(session), (tool) => TALK.has(tool));
  return {
    attach(ports) {
      // Only the person's own agents are reachable on the hub today (coordination's `canSee` answers no across people).
      const worksFor = (personId: string): string => (personId === principal.userId ? me : 'another person');
      // 2026-11-30: any of the person's sessions in any of their projects, idle or stopped ones too.
      attachHostExtension(ports, AGENTS, anySessionAgentsPort(services, principal, coordination, session, worksFor));
      if (!projectless) attachHostExtension(ports, LANES, lazyLanes(services, principal, session.projectId));
      // `merge_branch` (E1-lanes-git-04): a merge into the session's branch with the integrator's conflict help.
      if (!projectless) attachHostExtension(ports, MERGE, sessionMergePort(services, principal, session.projectId));
      room?.attach(ports);
    },
    async boundary(current, _signal, after) {
      if (after.some((name) => !TALK.has(name) && !ROOM_TALK.has(name))) coordination.noteProgress(current.id);
      if (after.length > 0) coordination.update(current.id, { doingNow: `ran ${after.join(', ')}` });
      const items = coordination.drain(current.id);
      // What the person's other sessions sent it (kept while it was not running too), shown in its chat as well.
      const kept = await handOverMessages(services, current.id, after.length === 0).catch((error: unknown) => {
        services.log.warn({ err: error, sessionId: current.id }, 'lanes: the waiting messages were not handed over');
        return null;
      });
      const posts = (await room?.boundary(after)) ?? null;
      return [
        ...(items.length === 0 ? [] : [renderForModel(items)]),
        ...(kept === null ? [] : [kept]),
        ...(posts === null ? [] : [posts]),
      ];
    },
  };
}
