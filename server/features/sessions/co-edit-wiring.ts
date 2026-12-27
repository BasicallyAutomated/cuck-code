/**
 * A session's co-editing (A4g.9; ../co-editing): the agent's `co-edit` folder over the app's shared live copies, and
 * the write guard on every turn's tool host.
 *
 *  - `sessionCoEdit` readies the project for co-editing (`coEditingOf(services).attach(project)`) and attaches
 *    `CO_EDIT` through `coEditToolPort`. Each agent's copies are those of the TREE its files are in (`placeOf`, asked
 *    at every call): its own lane's worktree (a worker with a lane of its own), else its session's lane worktree (a
 *    reply's subagents work in their parent's tree), else the project's folder. Its feature is that lane's, else the
 *    project's own tree (two sessions editing the project's tree are one feature, so they share one copy instead of
 *    writing over each other). A release with write lands in that tree, never in another session's.
 *  - `split` is the supervisor's step when the reply's work is split between subagents (A4g.9): each subagent that
 *    changes code in the session's tree is a part of the session's feature, with the files its task names
 *    (packages/agent-runtime/src/supervisor/split.ts); at every new part the parts so far go to `shareSplitWork`, and
 *    each file 2–3 of them touch is opened as one shared copy with those parts on it, so from then on a direct write of
 *    it is refused and their edits land in the one copy.
 *  - `ended`: a subagent's run ended, or the session was stopped: it leaves every copy it is on and is no part of a
 *    later split, so no finished agent holds a slot (backlog shared-file-stale-slots-wedge).
 *  - `guardedTurnHost` wraps the turn's host (a `ToolHost` or a port) with `guardToolHost`, for the tree the turn's
 *    session writes in: while a file is shared there, a direct `fs.write`/`edit`/`move`/`delete` or a `git.commit`
 *    staging it answers `protected_path` (`shared_copy`).
 *
 * Wired only while the co-editing module runs in this app. A failure to ready the project is logged and the session
 * runs without the folder (the guard still holds: it reads the app's shared copies, not the project's readiness).
 */
import type { AgentSession } from '@cuckcode/agent-runtime';
import { splitFeatureWork, type WorkPart } from '../../../packages/agent-runtime/src/supervisor/split.ts';
import type { RuntimePorts } from '@cuckcode/agent-runtime/ports';
import { attachHostExtension, CO_EDIT } from '@cuckcode/agent-runtime/tools';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { openForCode } from '../code/workspace.ts';
import { guardToolHost, guardToolHostPort } from '../co-editing/guard.ts';
import { MAIN_SPACE, type CoEditAgent } from '../co-editing/service.ts';
import { coEditToolPort } from '../co-editing/tool-port.ts';
import { coEditingOf } from '../co-editing/workspace.ts';
import type { SharingPlan } from '../co-editing/sharing-policy.ts';
import { shareSplitWork } from '../supervisor/co-edit-share.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import type { OpenedHost, OpenedPort } from './hosting.ts';
import { wiringMutant } from './wiring-mutants.ts';

export interface SessionCoEdit {
  attach(ports: RuntimePorts): void;
  /** A part of the reply's split work started (a subagent): the parts so far are shared by file. */
  split(part: WorkPart): Promise<SharingPlan | null>;
  /** `agentId`'s run ended (a subagent's round, or the session was stopped): it leaves every shared copy. */
  ended(agentId: string): Promise<void>;
}

const runs = (services: AppServices): boolean => moduleRuns(services, 'co-editing');

/** The feature a session edits for: its lane's, else the project's own tree. */
export const coEditFeatureOf = (projectId: string, laneId: string | null): string =>
  laneId === null ? `project:${projectId}` : `lane:${laneId}`;

interface LaneTree {
  readonly laneId: string;
  readonly tree: string;
}

/**
 * The lane worktree `sessionId` works in on this host, or null: the project's folder (the rule of
 * ../acceptance/host.ts › sessionTreeDir, which picks the folder a session's file tools write in).
 */
async function laneTreeOf(services: AppServices, projectId: string, sessionId: string): Promise<LaneTree | null> {
  if (!moduleRuns(services, 'lanes')) return null;
  try {
    const lane = await laneWorkspacesOf(services).laneOfSession(projectId, sessionId);
    if (lane !== null && lane.tree.machineId === null && !lane.treeRemoved)
      return { laneId: lane.id, tree: lane.tree.path };
  } catch {
    // No lanes service here: the project's folder.
  }
  return null;
}

/** The co-editing space of the tree `sessionId`'s turn host writes in: its lane's worktree, else the project's folder. */
export async function coEditSpaceOf(services: AppServices, projectId: string, sessionId: string): Promise<string> {
  return (await laneTreeOf(services, projectId, sessionId))?.tree ?? MAIN_SPACE;
}

export async function sessionCoEdit(
  services: AppServices,
  principal: Principal,
  session: Pick<AgentSession, 'id' | 'projectId' | 'title'>,
): Promise<SessionCoEdit | null> {
  if (!runs(services) || wiringMutant(services) === 'coEditOff') return null;
  try {
    const project = await withTenant(
      services.db,
      { userId: principal.userId, orgId: principal.org?.id ?? null },
      (db) => openForCode(db, services, principal, session.projectId, 'work'),
    );
    const coEdit = coEditingOf(services);
    await coEdit.attach(project);
    // An agent's tree: its own lane's (a worker with a lane), else its session's (the reply's subagents share it).
    const placeOf = async (agentId: string): Promise<LaneTree | null> =>
      (await laneTreeOf(services, project.id, agentId)) ??
      (agentId === session.id ? null : await laneTreeOf(services, project.id, session.id));
    const spaceOf = async (agentId: string): Promise<string> => (await placeOf(agentId))?.tree ?? MAIN_SPACE;
    const agentOf = async (sessionId: string): Promise<CoEditAgent> => ({
      id: sessionId,
      name:
        sessionId === session.id
          ? session.title || `session ${sessionId.slice(0, 8)}`
          : `agent ${sessionId.slice(0, 8)}`,
      featureId: coEditFeatureOf(project.id, (await placeOf(sessionId))?.laneId ?? null),
    });
    const port = coEditToolPort(coEdit.service, { projectId: project.id, agentOf, spaceOf });
    let parts: WorkPart[] = [];
    return {
      attach(ports) {
        attachHostExtension(ports, CO_EDIT, port);
      },
      async split(part) {
        if (wiringMutant(services) === 'noSplit') return null;
        parts.push(part);
        try {
          // Only the parts in the session's own tree can share its copies (a worker with a lane edits its own tree).
          const space = await spaceOf(session.id);
          const here: WorkPart[] = [];
          for (const each of parts) if ((await spaceOf(each.agentId)) === space) here.push(each);
          const featureId = (await agentOf(session.id)).featureId;
          const plan = shareSplitWork(services, project.id, splitFeatureWork(featureId, here), space);
          for (const group of plan?.groups ?? []) {
            for (const agentId of group.agents)
              await coEdit.service.open(project.id, group.path, await agentOf(agentId), space);
          }
          return plan;
        } catch (error) {
          services.log.warn({ err: error, sessionId: session.id }, 'sessions: the split work could not be shared');
          return null;
        }
      },
      async ended(agentId) {
        parts = parts.filter((part) => part.agentId !== agentId);
        await coEdit.service.leaveEverywhere(agentId);
      },
    };
  } catch (error) {
    services.log.warn({ err: error, sessionId: session.id }, 'sessions: co-editing could not be readied');
    return null;
  }
}

/** The turn's host with the co-editing write guard around it, for the tree `sessionId` writes in (unchanged without the module). */
export function guardedTurnHost(
  services: AppServices,
  projectId: string,
  opened: OpenedHost | OpenedPort,
  sessionId: string | null = null,
): OpenedHost | OpenedPort {
  if (!runs(services) || wiringMutant(services) === 'guardDropped') return opened;
  const guard = coEditingOf(services).service;
  const spaceOf = (): Promise<string> =>
    sessionId === null ? Promise.resolve(MAIN_SPACE) : coEditSpaceOf(services, projectId, sessionId);
  if ('port' in opened) return { ...opened, port: guardToolHostPort(opened.port, guard, projectId, spaceOf) };
  return { ...opened, host: guardToolHost(opened.host, guard, projectId, spaceOf) };
}
