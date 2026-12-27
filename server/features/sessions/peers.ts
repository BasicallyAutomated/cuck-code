/**
 * The other sessions of a project, as a new session sees them (2026-11-29): read from the session rows, the live turns of this app and the lane records, never from any message
 * or transcript (a session can hold hundreds of megabytes of transcript; none of it is read here).
 *
 * Only the person's own top-level sessions are seen: every query runs in their row-level-security transaction, and the
 * coordination directory reaches only their agents too (../lanes/workspace.ts › `canSee`). A crew member works in its
 * parent's tree and is not a session of its own here.
 */
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { agentNameOf } from '../lanes/session-tools.ts';
import type { CuckLane } from '../lanes/store.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { liveTurnsOf } from './live.ts';
import { asOwner } from './store.ts';

/** How long after its last activity a session still counts as working here (a turn ended, a card answered). */
export const ACTIVE_WINDOW_MS = 2 * 60 * 60 * 1000;

/** The most other sessions read for one arrival (the newest first). */
const MAX_PEERS = 50;

/** What runs a session's turns, as its row says (./on-claude-code.ts, ./runs-on.ts, ./client-host.ts). */
export type PeerEngine = 'claude-code' | 'agent' | 'peer-engine' | 'client';

export interface PeerSession {
  readonly id: string;
  readonly title: string;
  /** Its name in the coordination directory (`send_message` takes it). */
  readonly name: string;
  readonly engine: PeerEngine;
  /** A turn of it runs on this app now. */
  readonly running: boolean;
  /** Its row's status (`waiting`: a card waits on the person). */
  readonly status: string;
  /** When it last did something (its row's newest change or its newest reply's end), epoch ms. */
  readonly activeAt: number;
  /** The open lane it works in, or null (it works in the project's folder). */
  readonly lane: CuckLane | null;
}

/** Whether `peer` was active within the window at `now`. */
export const activeRecently = (peer: Pick<PeerSession, 'activeAt'>, now: number): boolean =>
  now - peer.activeAt <= ACTIVE_WINDOW_MS;

/** The person's other open top-level sessions in `projectId`, newest first (never `sessionId` itself). */
export async function peerSessions(
  services: AppServices,
  principal: Principal,
  projectId: string,
  sessionId: string,
): Promise<readonly PeerSession[]> {
  const owner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const rows = await asOwner(services, owner, (db) =>
    db
      .selectFrom('agent_sessions')
      .select(['id', 'title', 'status', 'updated_at', 'activity_at', 'claude_code', 'runs_on', 'tool_host'])
      .where('project_id', '=', projectId)
      // The person's own only (the old hosted build's row-level security said so; SQLite has none).
      .where('user_id', '=', principal.userId)
      .where('parent_id', 'is', null)
      .where('id', '!=', sessionId)
      .where('status', '!=', 'closed')
      .orderBy('updated_at', 'desc')
      .limit(MAX_PEERS)
      .execute(),
  );
  const live = liveTurnsOf(services);
  const lanes = laneWorkspacesOf(services);
  return Promise.all(
    rows.map(async (row): Promise<PeerSession> => {
      const session = { id: row.id, title: row.title };
      const activity = row.activity_at === null ? 0 : row.activity_at.getTime();
      return {
        id: row.id,
        title: row.title,
        name: agentNameOf(session),
        engine:
          row.runs_on !== null
            ? 'peer-engine'
            : row.tool_host === 'client'
              ? 'client'
              : row.claude_code === 1
                ? 'claude-code'
                : 'agent',
        running: live.running(row.id) !== null,
        status: row.status,
        activeAt: Math.max(row.updated_at.getTime(), activity),
        lane: await lanes.laneOfSession(projectId, row.id).catch(() => null),
      };
    }),
  );
}
