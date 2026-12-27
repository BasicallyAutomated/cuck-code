/**
 * A session's arrival at each of its turns (2026-11-29: several sessions in one project "just handle it"),
 * decided before the turn starts on any engine (./service.ts › replyEvents) and told to the model in the turn's own
 * context, on this app's agent (./service.ts › turnSections) and on Claude Code (./on-claude-code.ts, the turn's
 * preamble) alike:
 *
 *  - WHERE IT WORKS (./own-lane.ts): the project's folder, unless a lane was asked for (the chat's own, or the
 *    project's lane per chat). At its first turn in the folder it is told who else works there and how to share it;
 *    while it is in a lane, each turn says the branch, the worktree, what of the base was brought in and how its work
 *    goes back; a lane asked for and not made is said once, with why.
 *  - WHO ELSE (./peers-brief.ts): at its first turn, the other sessions active in the project and what they claim.
 *
 * Only a session whose turns run on this app over the project's own folder arrives: a projectless chat, a client-hosted
 * session, one on a paired peer's engine, a worker lease or an SSH machine works where it is placed. Nothing here ever
 * fails a turn: a problem is logged and the turn runs as it would have.
 */
import type { AgentSession, ContextSection } from '@cuckcode/agent-runtime';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { openForCode } from '../code/workspace.ts';
import { laneSyncNote } from '../lanes/lane-sync.ts';
import { lentFilesNote } from '../lanes/seed-files.ts';
import { mergesItself, type CuckLane } from '../lanes/store.ts';
import { arriveInProject, type LaneArrival } from './own-lane.ts';
import { peerSessions, type PeerSession } from './peers.ts';
import { peersBrief } from './peers-brief.ts';
import { asOwner } from './store.ts';

/** The labels of the two parts (a test reads them; the model sees them as section headings). */
export const WHERE_YOU_WORK = 'Where you work';
export const OTHER_SESSIONS = 'Other sessions in this project';

const MAX_REMEMBERED = 500;
const notes = new WeakMap<AppServices, Map<string, readonly ContextSection[]>>();

function notesOf(services: AppServices): Map<string, readonly ContextSection[]> {
  let found = notes.get(services);
  if (found === undefined) {
    found = new Map();
    notes.set(services, found);
  }
  return found;
}

/** What the session's current turn is told about where it works and who else is here (none: nothing). */
export const arrivalNotesOf = (services: AppServices, sessionId: string): readonly ContextSection[] =>
  notesOf(services).get(sessionId) ?? [];

function remember(services: AppServices, sessionId: string, sections: readonly ContextSection[]): void {
  const map = notesOf(services);
  map.delete(sessionId);
  if (sections.length === 0) return;
  map.set(sessionId, sections);
  if (map.size > MAX_REMEMBERED) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

const namesOf = (peers: readonly PeerSession[]): string => peers.map((peer) => peer.name).join(', ');

/** The lane's part of the turn's context: where the session works and how its work goes back. */
export function laneNote(arrival: LaneArrival): string | null {
  if (arrival.kind === 'folder' && arrival.why === 'returned')
    return `Your lane "${arrival.after.title}" (${arrival.after.branch}) ${arrival.after.status === 'merged' ? `was merged back into ${arrival.after.base}` : 'was discarded (nothing of it was merged; its branch keeps its commits)'}: you work in the project's folder again (branch ${arrival.after.base}), from its current head. Do not go back to the lane's old worktree.`;
  if (arrival.kind === 'folder') {
    if (arrival.others.length === 0) return null;
    return `You work in the project's folder, on its checked-out branch, together with ${namesOf(arrival.others)}, who ${arrival.others.length === 1 ? 'is' : 'are'} working here too: you see each other's files as they are, committed or not. Before you change a file someone else may be changing, read it again; say what you take on in the room (claim a path) and read the room (read_room). If you change a file another session changed in the last half hour you will be told. Nobody works on a separate branch unless the person asks for it.`;
  }
  if (arrival.kind === 'skipped')
    return `A lane of your own was asked for, and could not be made: ${arrival.why}. You work in the project's folder (other sessions may be working there too: the project room, read_room, and list_agents say who does what).`;
  const lane: CuckLane = arrival.lane;
  const why =
    arrival.opened && arrival.asked !== null
      ? arrival.asked === 'chat'
        ? ' The person asked for it on this chat.'
        : ' This project gives every chat its own lane.'
      : '';
  const sync = laneSyncNote(lane, arrival.sync);
  const lent = lentFilesNote(lane.id, lane.tree.path);
  const after =
    arrival.after === undefined
      ? ''
      : ` (Your last lane, ${arrival.after.branch}, ${arrival.after.status === 'merged' ? `was merged back into ${lane.base}` : 'was discarded'}; this one starts from the new head.)`;
  return [
    `You work in your own lane, not in the project's folder: branch ${lane.branch}, made from ${lane.base} at ${lane.baseCommit.slice(0, 7)}, in its own worktree ${lane.tree.path}.${why}${after}`,
    `Your files, commands and commits are this worktree's; leave the project's folder and ${lane.base} alone. Commit your work on ${lane.branch}.`,
    ...(sync === null ? [] : [sync]),
    ...(lent === null ? [] : [lent]),
    `You may read the project folder (${lane.base}'s working files, with any uncommitted work there) but never change it.`,
    mergesItself(lane)
      ? `It goes back to ${lane.base} by itself, through the project's merge queue: commit your work on ${lane.branch} before your turn ends, and once a turn ends with committed work and a clean worktree the lane is merged onto the current ${lane.base} when the project's checks pass for the result (call mark_lane_ready to send it sooner). Never merge, commit or push onto ${lane.base} yourself. A conflict or failing checks come back to you with the files: rebase ${lane.branch} onto ${lane.base}, resolve, commit and check again. When ${lane.base} moves you are told, and your next turn brings it in. run_tests tests this lane's tree.`
      : `It goes back to ${lane.base} through the project's merge queue, never by a merge, commit or push of yours onto ${lane.base}: when the work is done, committed on ${lane.branch} and checked, call mark_lane_ready (Merge back) as your last step. The queue merges it onto the current ${lane.base} only when the project's checks pass for the merged result (meanwhile it waits and says why). A conflict comes back to you with the files: merge or rebase ${lane.base} into ${lane.branch}, resolve, check again and call mark_lane_ready again. When ${lane.base} moves you are told. run_tests tests this lane's tree.`,
  ].join('\n');
}

/** When the session's newest turn started (null: it has none, and the one about to start is its first). */
async function lastTurnAt(services: AppServices, principal: Principal, sessionId: string): Promise<number | null> {
  const owner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const row = await asOwner(services, owner, (db) =>
    db
      .selectFrom('agent_turns')
      .select('started_at')
      .where('session_id', '=', sessionId)
      .orderBy('started_at', 'desc')
      .limit(1)
      .executeTakeFirst(),
  );
  return row === undefined ? null : row.started_at.getTime();
}

/**
 * Decides where `session`'s next turn works and remembers what it is told (`arrivalNotesOf`). `mode`: the person's
 * ceiling, the mode a new lane gets; null: the session is placed elsewhere (nothing is decided or told). Answers the
 * lane decision, or null when there is none to make (placed elsewhere, or the lanes do not run here).
 */
export async function arriveForTurn(
  services: AppServices,
  principal: Principal,
  session: AgentSession,
  mode: CuckLane['mode'] | null,
): Promise<LaneArrival | null> {
  remember(services, session.id, []);
  if (mode === null || !moduleRuns(services, 'lanes')) return null;
  try {
    const project = await withTenant(
      services.db,
      { userId: principal.userId, orgId: principal.org?.id ?? null },
      (db) => openForCode(db, services, principal, session.projectId, 'work'),
    );
    const last = await lastTurnAt(services, principal, session.id);
    const first = last === null;
    const arrival = await arriveInProject(services, principal, session, project, { lastTurnAt: last, mode });
    const sections: ContextSection[] = [];
    const note = laneNote(arrival);
    // A lane it could not get is said at the first turn only, a return to the folder once; its own lane at every
    // turn (a compaction forgets).
    if (note !== null && (arrival.kind === 'lane' || first || arrival.kind === 'folder'))
      sections.push({ kind: 'brief', label: WHERE_YOU_WORK, text: note });
    if (first) {
      const brief = await peersBrief(
        services,
        principal,
        project,
        await peerSessions(services, principal, project.id, session.id),
      );
      if (brief !== null) sections.push({ kind: 'brief', label: OTHER_SESSIONS, text: brief });
    }
    remember(services, session.id, sections);
    return arrival;
  } catch (error) {
    services.log.warn({ err: error, sessionId: session.id }, 'sessions: where the turn works was not decided');
    return null;
  }
}
