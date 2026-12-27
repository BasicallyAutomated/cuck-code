/**
 * Where a chat works: the project's own folder, like a person would, unless someone asked for a lane
 * (2026-11-30). Until then (2026-11-29) a chat whose first turn began
 * while another was "working" (a turn running, or active in the last two hours while the folder had uncommitted
 * changes, which for a person who commits rarely is always) got a lane of its own from the last COMMIT, without
 * anyone asking: the Website's new chat started without the game the other chat had just written (uncommitted, in the
 * folder), and the person met a card with only "Merge back" on it.
 *
 * The rule, decided before every turn (./arrival.ts):
 *
 *  - IN THE FOLDER BY DEFAULT. A chat works in the project's folder on its checked-out branch; several chats in one
 *    project share it, see each other's work (committed or not) and coordinate through the room and its claims; the
 *    first turn names the others (./peers-brief.ts), and a chat that edits a file another chat changed in the last
 *    half hour is told at its next step (./folder-edits.ts). Nothing is forked silently.
 *  - A LANE ONLY WHEN ASKED: the person's on a chat (`openCodeSessionLane`, `openOwnLane`), or
 *    the project's `chatLanes` switch (off by default: every chat's first turn gets its own lane). A crew or a workflow
 *    that needs isolation (a task branch, a Best-of-N attempt) opens its own lanes, as before. A chat's own lane is
 *    `session/<title>-<id>` from the branch the folder has checked out, through `LaneService.open` (the single sink),
 *    with the chat as its worker and the person's ceiling as its mode.
 *  - A LANE KEEPS UP WITH ITS BASE: each turn in it starts with the base's new commits brought in when that is clean
 *    (../lanes/lane-sync.ts), and is told when they could not be.
 *  - A LANE GOES BACK BY ITSELF: a turn that ends with committed work and a clean tree marks it ready
 *    (../lanes/merge-back.ts › `turnEnded`); only a real conflict or a red gate comes back, to the chat and its card.
 *    The person can always Merge back or Discard it from the card.
 *  - AFTER IT ENDS (merged or discarded) the chat's next turn works in the folder again, from its current head (a fresh
 *    lane only after a merge in a project whose `chatLanes` is on).
 *  - SKIPPED, and said, when a lane was asked for and cannot be made: not a git repository, no commit, a detached HEAD,
 *    the lane limit, git refusing the tree. The chat works in the folder.
 *
 * A new lane is said in the project room as the chat's own post. Lanes in one project are opened one at a time.
 */
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import type { AgentSession } from '@cuckcode/agent-runtime';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import type { OpenProject } from '../code/workspace.ts';
import { roomServiceOver } from '../coordination/room-app.ts';
import { projectRoom } from '../coordination/room.ts';
import { syncLaneWithBase, type LaneSync } from '../lanes/lane-sync.ts';
import { LaneError } from '../lanes/service.ts';
import { agentNameOf } from '../lanes/session-tools.ts';
import { OWN_LANE_PREFIX, type CuckLane } from '../lanes/store.ts';
import { treeDirty } from '../lanes/merge-back.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { activeRecently, peerSessions, type PeerSession } from './peers.ts';
import { slugOf } from './task-branches.ts';

/** Who asked for a chat's lane: the person on this chat, or the project's switch. */
/** Why a lane was made: the person on the chat, the project's switch, a parent's worker, or the chat's agent itself. */
export type LaneAsk = 'chat' | 'project' | 'worker' | 'self';

export type LaneArrival =
  /**
   * It works in the project's folder: by default (`default`, `others`: the person's other chats working in the folder
   * now, said at its first turn) or at a later turn (`not-first`).
   */
  | { readonly kind: 'folder'; readonly why: 'default' | 'not-first'; readonly others: readonly PeerSession[] }
  /** Its lane ended (merged back, or discarded) since its last turn: the folder again. */
  | { readonly kind: 'folder'; readonly why: 'returned'; readonly after: CuckLane }
  /** It works in its own lane: made now (`opened`) or earlier; `sync`: its base brought in before this turn. */
  | {
      readonly kind: 'lane';
      readonly lane: CuckLane;
      readonly opened: boolean;
      readonly asked: LaneAsk | null;
      readonly sync: LaneSync | null;
      readonly after?: CuckLane;
    }
  /** A lane was asked for and could not be made: it works in the folder, and `why` says so. */
  | { readonly kind: 'skipped'; readonly why: string };

/** One lane opening at a time per project (per app). */
const queues = new WeakMap<AppServices, Map<string, Promise<unknown>>>();

function oneAtATime<T>(services: AppServices, projectId: string, work: () => Promise<T>): Promise<T> {
  let byProject = queues.get(services);
  if (byProject === undefined) {
    byProject = new Map();
    queues.set(services, byProject);
  }
  const before = byProject.get(projectId) ?? Promise.resolve();
  const next = before.then(work, work);
  const settled = next.catch(() => undefined);
  byProject.set(projectId, settled);
  void settled.then(() => {
    if (byProject.get(projectId) === settled) byProject.delete(projectId);
  });
  return next;
}

/** The branch a chat's own lane gets: `session/<title's slug>-<the session id's first eight characters>`. */
export const ownLaneBranch = (session: Pick<AgentSession, 'id' | 'title'>): string =>
  `${OWN_LANE_PREFIX}${slugOf(session.title)}-${session.id
    .replace(/[^a-z0-9]/gi, '')
    .slice(0, 8)
    .toLowerCase()}`;

/** Whether the project's folder has uncommitted changes, the app's data folders aside (null: git could not say). */
async function folderDirty(services: AppServices, project: OpenProject): Promise<boolean | null> {
  try {
    return await treeDirty(services, (await laneWorkspacesOf(services).lanes(project)).git, project.dir);
  } catch {
    return null;
  }
}

/**
 * The person's other chats working in the project's folder now: a turn running there, or active in the last two
 * hours while the folder has uncommitted changes. What a chat arriving in the folder is told (never a reason to fork).
 */
export async function folderPeers(
  services: AppServices,
  principal: Principal,
  project: OpenProject,
  sessionId: string,
): Promise<readonly PeerSession[]> {
  const now = services.now().getTime();
  const inFolder = (await peerSessions(services, principal, project.id, sessionId)).filter(
    (peer) => peer.lane === null,
  );
  const busy = inFolder.filter((peer) => peer.running);
  const recent = inFolder.filter((peer) => !peer.running && activeRecently(peer, now));
  const dirty = recent.length > 0 && (await folderDirty(services, project)) === true;
  return [...busy, ...(dirty ? recent : [])];
}

const repositoryOf = async (dir: string): Promise<boolean> =>
  (await lstat(path.join(dir, '.git')).catch(() => null)) !== null;

/**
 * Opens `session`'s own lane in `project` (`asked`: who asked for it). Answers the lane, or why it could not be made.
 * A chat with an open lane already gets that one.
 */
export async function openOwnLane(
  services: AppServices,
  principal: Principal,
  session: Pick<AgentSession, 'id' | 'title'>,
  project: OpenProject,
  options: {
    readonly mode: CuckLane['mode'];
    readonly asked: LaneAsk;
    /** The branch it starts from (a worker: its parent's); absent: the branch the folder has checked out. */
    readonly base?: string;
  },
): Promise<{ readonly lane: CuckLane; readonly opened: boolean } | { readonly skipped: string }> {
  const workspaces = laneWorkspacesOf(services);
  return oneAtATime(services, project.id, async () => {
    const held = await workspaces.laneOfSession(project.id, session.id);
    if (held !== null) return { lane: held, opened: false };
    if (!(await repositoryOf(project.dir))) return { skipped: 'the project folder is not a git repository' };
    let lanes;
    try {
      lanes = (await workspaces.lanes(project)).lanes;
    } catch (error) {
      return {
        skipped: `its lanes could not be opened (${error instanceof Error ? error.message : 'unknown error'})`,
      };
    }
    const base = options.base ?? (await lanes.git.headBranch().catch(() => null));
    if (base === null)
      return { skipped: 'the project folder is on a detached HEAD, so there is no branch to start from' };
    if ((await lanes.git.resolve(base).catch(() => null)) === null)
      return { skipped: `the project's branch ${base} has no commit yet` };
    const mine = (await workspaces.store.listByProject(project.id)).filter((lane) =>
      lane.workers.some((worker) => worker.kind !== 'person' && worker.id === session.id),
    );
    try {
      const { lane } = await lanes.open({
        projectId: project.id,
        title: session.title,
        // A second lane of the same chat (its first ended) gets the next number.
        branch: mine.length === 0 ? ownLaneBranch(session) : `${ownLaneBranch(session)}-${String(mine.length + 1)}`,
        base,
        claims: [],
        mode: options.mode,
        workers: [{ kind: 'session', id: session.id, name: agentNameOf(session) }],
        openedBy: session.id,
      });
      await sayInRoom(services, principal, session, project, lane, options.asked);
      return { lane, opened: true };
    } catch (error) {
      if (error instanceof LaneError && error.code === 'limit')
        return { skipped: `the lane limit is reached (${error.message})` };
      return {
        skipped: `git could not make its tree (${error instanceof Error ? error.message : 'unknown error'})`,
      };
    }
  });
}

/** Where `session` works at its turn, as this rule decides it (see the header). */
export async function arriveInProject(
  services: AppServices,
  principal: Principal,
  session: AgentSession,
  project: OpenProject,
  /** `lastTurnAt`: when its newest earlier turn started (null: this is its first). */
  options: { readonly lastTurnAt: number | null; readonly mode: CuckLane['mode'] },
): Promise<LaneArrival> {
  const workspaces = laneWorkspacesOf(services);
  const held = await workspaces.laneOfSession(project.id, session.id);
  if (held !== null && held.tree.machineId === null && !held.treeRemoved) {
    const { lanes } = await workspaces.lanes(project);
    const sync = await syncLaneWithBase(services, lanes, held).catch(() => null);
    const lane = (await lanes.get(held.id).catch(() => null)) ?? held;
    return { kind: 'lane', lane, opened: false, asked: null, sync };
  }
  // Its own lane ended (merged back, or discarded) since its last turn began: it arrives again, from the new head.
  const mine = (await workspaces.store.listByProject(project.id)).filter((lane) =>
    lane.workers.some((worker) => worker.kind !== 'person' && worker.id === session.id),
  );
  const after = mine
    .filter((lane) => lane.endedAt !== null)
    .sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0))
    .at(-1);
  const returning = options.lastTurnAt !== null && after !== undefined && (after.endedAt ?? 0) >= options.lastTurnAt;
  if (options.lastTurnAt !== null && !returning) return { kind: 'folder', why: 'not-first', others: [] };
  // A lane per chat only when the project asks for it; after a discard, the folder whatever the switch says.
  const perChat = project.settings.chatLanes && (!returning || after.status === 'merged');
  if (!perChat) {
    if (returning) return { kind: 'folder', why: 'returned', after };
    return { kind: 'folder', why: 'default', others: await folderPeers(services, principal, project, session.id) };
  }
  const made = await openOwnLane(services, principal, session, project, { mode: options.mode, asked: 'project' });
  if ('skipped' in made) return { kind: 'skipped', why: made.skipped };
  return {
    kind: 'lane',
    lane: made.lane,
    opened: made.opened,
    asked: 'project',
    sync: null,
    ...(returning ? { after } : {}),
  };
}

/** The new lane, said in the project room as the chat's own post (best effort: never fails a turn). */
async function sayInRoom(
  services: AppServices,
  principal: Principal,
  session: Pick<AgentSession, 'id' | 'title'>,
  project: OpenProject,
  lane: CuckLane,
  asked: LaneAsk,
): Promise<void> {
  const why =
    asked === 'chat'
      ? 'the person asked for it on this chat'
      : asked === 'worker'
        ? 'my parent chat started me as a worker on my own lane'
        : asked === 'self'
          ? 'my work needs to stay apart from the shared project folder'
          : 'this project gives every chat its own lane';
  const text = `I work in my own lane, branch ${lane.branch} (from ${lane.base}), because ${why}. I will not edit the project folder; my work goes back to ${lane.base} by itself once it is committed and merges cleanly.`;
  try {
    await withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (db) =>
      roomServiceOver(services, db).post(
        projectRoom(project.id, project.place.orgId),
        { kind: 'agent', sessionId: session.id, name: agentNameOf(session), personId: principal.userId },
        { kind: 'text', text },
      ),
    );
  } catch (error) {
    services.log.warn({ err: error, sessionId: session.id }, 'sessions: a new lane was not said in the room');
  }
}
