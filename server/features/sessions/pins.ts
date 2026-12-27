/**
 * Pinned sessions (2026-11-25;
 * migration 0012; src/api/contract/code.ts › CodeSession.pinnedAt).
 *  - `updateCodeSession { pinned }` pins or unpins. Pinning a pinned session keeps its time (it does not jump the
 *    others); closing a session unpins it (done means done).
 *  - A project's session list and the projectless chats list pinned sessions first, the newest pin first, then in
 *    their usual order (./pin-order.ts › `PINNED_FIRST`).
 *  - `listPinnedCodeSessions` lists the person's open pinned sessions ACROSS projects, each with its project's name
 *    (null for a projectless chat). A pin in a project the person can no longer see is left out, never shown.
 * The pin lives on the session row, so it follows the person to every device.
 */
import type { Kysely } from 'kysely';
import type { ListPinnedCodeSessionsResult, PinnedCodeSession } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { projectsDb } from '../code/projects-repo.ts';
import { visibleProjects } from '../code/projects-service.ts';
import { pinnedAtOf } from './pin-order.ts';
import { savedEffortOf } from './choice.ts';
import { asProjectless } from './projectless.ts';
import { findChatsContainer } from './projectless-runtime.ts';
import { answeringReply, ownerOf, waitsOnPerson } from './service.ts';
import { asOwner, sessionOf, sessionsDb } from './store.ts';
import { codeSessionOf } from './view.ts';

/** At most this many pinned sessions are listed across projects. */
export const PINNED_LIMIT = 100;

/** A session's message count counts at most this many of its turns (what the store's `listTurns` reads). */
const TURNS_COUNTED = 1000;

export async function sessionPinOf(
  db: Kysely<CoreTables>,
  sessionId: string,
): Promise<{ readonly pinnedAt: string | null }> {
  const row = await sessionsDb(db)
    .selectFrom('agent_sessions')
    .select(['pinned_at'])
    .where('id', '=', sessionId)
    .executeTakeFirst();
  return { pinnedAt: row === undefined ? null : pinnedAtOf(row) };
}

/** Pins (at `at`, unless it is pinned already) or unpins the session. */
export async function setSessionPin(
  db: Kysely<CoreTables>,
  sessionId: string,
  pinned: boolean,
  at: Date,
): Promise<void> {
  const update = sessionsDb(db).updateTable('agent_sessions').where('id', '=', sessionId);
  if (pinned) await update.set({ pinned_at: at }).where('pinned_at', 'is', null).execute();
  else await update.set({ pinned_at: null }).execute();
}

/** `listPinnedCodeSessions`: the person's open pinned sessions across projects, the newest pin first. */
export async function listPinnedSessions(
  services: AppServices,
  principal: Principal,
): Promise<ListPinnedCodeSessionsResult> {
  const owner = ownerOf(principal);
  const rows = await asOwner(services, owner, (db) =>
    db
      .selectFrom('agent_sessions')
      .selectAll()
      .where('user_id', '=', owner.userId)
      .where('parent_id', 'is', null)
      .where('pinned_at', 'is not', null)
      .where('status', '<>', 'closed')
      .orderBy('pinned_at', 'desc')
      .orderBy('id', 'desc')
      .limit(PINNED_LIMIT)
      .execute(),
  );
  if (rows.length === 0) return { sessions: [] };
  const projectIds = [...new Set(rows.map((row) => row.project_id))];
  const projects = await visibleProjects(projectsDb(services.db), principal).where('p.id', 'in', projectIds).execute();
  const names = new Map(projects.map((project) => [project.id, project.name]));
  const chats = await findChatsContainer(services, principal);
  // Each session's message count from ONE count of its turns' rows (2026-11-29): reading the turns themselves loaded
  // every pinned chat's whole transcript (some are hundreds of megabytes) on each home load. The same number the store's
  // `listTurns` gives: settled, not rewound, at most 1000 turns, two messages each.
  const counts = await asOwner(services, owner, (db) =>
    db
      .selectFrom('agent_turns')
      .select((eb) => ['session_id', eb.fn.countAll<number | bigint>().as('turns')])
      .where(
        'session_id',
        'in',
        rows.map((row) => row.id),
      )
      .where('status', '<>', 'running')
      .where('rewound_at', 'is', null)
      .groupBy('session_id')
      .execute(),
  );
  const turnsOf = new Map(counts.map((row) => [row.session_id, Number(row.turns)]));
  const countOf = (id: string): number => Math.min(turnsOf.get(id) ?? 0, TURNS_COUNTED) * 2;
  const sessions: PinnedCodeSession[] = [];
  for (const row of rows) {
    const projectless = row.project_id === chats;
    const name = names.get(row.project_id);
    // A project the person cannot see any more (left the organisation, removed as a member): not listed.
    if (!projectless && name === undefined) continue;
    const view = {
      ...codeSessionOf(
        sessionOf(row),
        countOf(row.id),
        row.tool_host,
        answeringReply(services, row.id),
        { focusPath: row.focus_path, areaId: row.area_id },
        waitsOnPerson(services, row.id),
      ),
      modelId: row.model_id,
      effort: savedEffortOf(row),
      pinnedAt: pinnedAtOf(row),
    };
    sessions.push({ session: projectless ? asProjectless(view) : view, projectName: name ?? null });
  }
  return { sessions };
}
