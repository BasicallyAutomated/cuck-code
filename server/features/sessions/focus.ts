/**
 * A session's focus (src/api/contract/code.ts › CodeSession.focusPath / areaId; docs/design/DESIGN.md § Shared memory
 * › Areas): the folder the session works in, the start folder for instruction loading and its primary area for
 * memory. Context, never access: files outside it stay reachable.
 *
 *  - Given at the start or changed later: `focusPath`, or `areaId` alone (the area's folder). With both, the folder
 *    must lie inside the area. The server derives `areaId` from the folder (`areaForPath` over the project's confirmed
 *    areas); a client's `areaId` is never trusted alone.
 *  - Suggested when nobody gave one: after the session's FIRST finished turn, the area of the first path that turn
 *    touched becomes its focus (`suggestFocus`), which the session header shows and the person may change. A
 *    suggested focus is marked (`focus_source`, migration 0008): it scopes retrieval like any focus, but a new note
 *    takes its area only on the note's own evidence (../memory/session.ts › `remember`, the learner).
 *  - The folder must exist in the project (a typo never becomes a focus), when the hub holds the files. A
 *    client-hosted session's folder lives on the client (the CLI resolved it from its own checkout, possibly a
 *    worktree holding folders the hub's copy lacks), so there `dir` is null and only the path's shape is checked.
 *
 * Stored on `agent_sessions.focus_path` / `area_id` (sessions migration 0007).
 */
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { Kysely } from 'kysely';
import { normalizeAreaPath } from '@cuckcode/agent-runtime/areas';
import type { CoreTables } from '../../core/db/database.ts';
import { notFound, validation } from '../../core/errors.ts';
import { confirmedAreasOf, scopingAreaFor, type ScopingArea } from '../code/areas/repo.ts';
import { sessionsDb } from './store.ts';

export interface SessionFocus {
  readonly focusPath: string | null;
  readonly areaId: string | null;
}

export const ROOT_FOCUS: SessionFocus = { focusPath: null, areaId: null };

/**
 * The focus a request asks for, checked against the project (`dir` its folder, null when the files live on the
 * client): absent fields answer `undefined` (no change). Refuses a folder that does not exist (when `dir` is known),
 * an unknown or unconfirmed area, and a folder outside the area.
 */
export async function resolveFocus(
  db: Kysely<CoreTables>,
  projectId: string,
  dir: string | null,
  request: { readonly focusPath?: string | null; readonly areaId?: string | null },
): Promise<SessionFocus | undefined> {
  if (request.focusPath === undefined && request.areaId === undefined) return undefined;
  const areas = await confirmedAreasOf(db, projectId);
  let focusPath: string | null;
  try {
    focusPath =
      request.focusPath === undefined || request.focusPath === null ? null : normalizeAreaPath(request.focusPath);
  } catch {
    throw validation('A focus is a folder relative to the project root.');
  }
  if (request.areaId !== undefined && request.areaId !== null) {
    const named: ScopingArea | null = areas.find((area) => area.id === request.areaId) ?? null;
    if (named === null) throw notFound('The area');
    if (request.focusPath === undefined) focusPath = named.path;
    else if (focusPath === null || !(focusPath === named.path || focusPath.startsWith(`${named.path}/`))) {
      throw validation('The focus folder must lie inside the area.');
    }
  }
  if (focusPath === null) return ROOT_FOCUS;
  if (dir === null) return { focusPath, areaId: scopingAreaFor(areas, focusPath)?.id ?? null };
  const info = await stat(path.join(dir, ...focusPath.split('/'))).catch(() => null);
  if (info?.isDirectory() !== true) throw validation('There is no such folder in this project.');
  return { focusPath, areaId: scopingAreaFor(areas, focusPath)?.id ?? null };
}

/** Stores a session's focus (`db` already scoped to its person); `suggested` when the server chose it. */
export async function setSessionFocus(
  db: Kysely<CoreTables>,
  sessionId: string,
  focus: SessionFocus,
  source: 'person' | 'suggested' = 'person',
): Promise<void> {
  await sessionsDb(db)
    .updateTable('agent_sessions')
    .set({ focus_path: focus.focusPath, area_id: focus.areaId, focus_source: source === 'suggested' ? source : null })
    .where('id', '=', sessionId)
    .execute();
}

/** A session's stored focus (the root when the row is not visible). */
export async function sessionFocusOf(db: Kysely<CoreTables>, sessionId: string): Promise<SessionFocus> {
  const row = await sessionsDb(db)
    .selectFrom('agent_sessions')
    .select(['focus_path', 'area_id'])
    .where('id', '=', sessionId)
    .executeTakeFirst();
  return row === undefined ? ROOT_FOCUS : { focusPath: row.focus_path, areaId: row.area_id };
}

/**
 * The suggested focus (see the file header): set once, after the first finished turn, when the session has none and
 * that turn touched a path inside a confirmed (not promoted) area. Answers the focus it set, or null.
 */
export async function suggestFocus(
  db: Kysely<CoreTables>,
  sessionId: string,
  place: {
    readonly focusPath: string | null;
    readonly areaId: string | null;
    readonly finishedTurns: number;
    readonly touched: readonly string[];
  },
  areas: readonly ScopingArea[],
): Promise<SessionFocus | null> {
  if (place.focusPath !== null || place.areaId !== null || place.finishedTurns !== 1) return null;
  for (const touched of place.touched) {
    const area = scopingAreaFor(areas, touched);
    if (area === null || area.promoted) continue;
    const focus = { focusPath: area.path, areaId: area.id };
    await setSessionFocus(db, sessionId, focus, 'suggested');
    return focus;
  }
  return null;
}
