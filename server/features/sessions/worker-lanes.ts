/**
 * A worker's own lane (2026-12-11; agent-runtime's subagents/crew.ts › WorkerLanePort). A worker its parent starts with a lane gets
 * a lane of its own, through the same path as a chat's own lane (./own-lane.ts › openOwnLane, `session/…` branch):
 *
 *  - FROM ITS PARENT'S BRANCH: the parent chat's own lane when it has one, else the branch the folder has checked out;
 *  - ITS TOOLS WORK THERE: its runtime's tool host is opened for its own session, and a session's files, commands and
 *    sandbox are its lane's worktree (./hosting.ts › sessionTreeDir): no worktree outside the project, no shell
 *    workaround;
 *  - IT GOES BACK BY ITSELF: after each of its rounds the lane merges itself back into that branch when its work is
 *    committed and its tree clean (../lanes/merge-back.ts › turnEnded); a conflict or a red gate comes back to it.
 *
 * A lane that cannot be made (not a git repository, the lane limit, …) refuses the start, saying why and that the
 * worker can run without one, in the parent's folder.
 */
import type { AgentSession, ToolHostPort } from '@cuckcode/agent-runtime';
import type { CrewRuntime, WorkerLanePort } from '@cuckcode/agent-runtime/subagents';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { openForCode } from '../code/workspace.ts';
import { mergeBackOf } from '../lanes/merge-back.ts';
import type { CuckLane } from '../lanes/store.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { hostingOf, lazyToolHost, turnHost } from './hosting.ts';
import { openOwnLane } from './own-lane.ts';

export interface WorkerLaneWiring {
  /** The mode its lane records (the person's ceiling, as a chat's own lane). */
  readonly mode: CuckLane['mode'];
  /** The worker's runtime over its own tool host (the crew's member runtime, on that host). */
  readonly runtimeOn: (host: ToolHostPort) => CrewRuntime;
  /** The model its turns run on, for the folder-edit notes (./folder-edits.ts). */
  readonly modelOf?: () => string | null;
}

/** The crew's lanes port for `principal`'s reply, or null where lanes do not run. */
export function workerLanes(
  services: AppServices,
  principal: Principal,
  wiring: WorkerLaneWiring,
): WorkerLanePort | null {
  if (!moduleRuns(services, 'lanes')) return null;
  const hosting = hostingOf(services);
  return {
    async open({ session, parent }: { readonly session: AgentSession; readonly parent: AgentSession }) {
      const project = await withTenant(
        services.db,
        { userId: principal.userId, orgId: principal.org?.id ?? null },
        (db) => openForCode(db, services, principal, parent.projectId, 'work'),
      );
      const parentLane = await laneWorkspacesOf(services).laneOfSession(project.id, parent.id);
      const base = parentLane !== null && parentLane.endedAt === null ? parentLane.branch : undefined;
      const made = await openOwnLane(services, principal, session, project, {
        mode: wiring.mode,
        asked: 'worker',
        ...(base === undefined ? {} : { base }),
      });
      if ('skipped' in made)
        throw new Error(
          `no lane was made for this worker: ${made.skipped}. Start it without a lane: it then works in your folder.`,
        );
      const host = lazyToolHost(
        () => turnHost(services, hosting, principal, project.id, session.id, wiring.modelOf),
        session.id,
      );
      return {
        runtime: wiring.runtimeOn(host),
        worktree: { path: made.lane.tree.path, branch: made.lane.branch, head: made.lane.baseCommit },
      };
    },
    roundEnded(session) {
      mergeBackOf(services).turnEnded(session.projectId, session.id);
    },
  };
}
