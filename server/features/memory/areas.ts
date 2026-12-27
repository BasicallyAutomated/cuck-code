/**
 * Project areas in the server's memory (docs/design/DESIGN.md § Shared memory › Areas): a session's area scope (its
 * focus area, the folders it touched lately, the areas it worked in this session, and the sibling areas whose notes
 * stay out), and moving an area's notes
 * when the area is promoted to its own project (and back).
 *
 * A session's focus lives on its row (`agent_sessions.focus_path` / `area_id`, sessions migration 0007); the touched
 * paths come from its last finished turns' tool calls (`path` / `paths`, the same fields tripwires match). The
 * project's confirmed areas come from ../code/areas/repo.ts.
 */
import type { Kysely } from 'kysely';
import {
  anchorKey,
  siblingAreas,
  type Anchor,
  type AreaScope,
  type EngineDeps,
  type RevisionActor,
} from '@cuckcode/memory';
import { normalizeAreaPath } from '@cuckcode/agent-runtime/areas';
import type { Turn } from '@cuckcode/agent-runtime';
import type { CoreTables } from '../../core/db/database.ts';
import { confirmedAreasOf, scopingAreaFor, type ScopingArea } from '../code/areas/repo.ts';
import { sessionsDb } from '../sessions/store.ts';

/** How many of a session's last finished turns count as "recently touched". */
export const RECENT_TURNS = 3;
/** How many of its last finished turns say which areas the session has worked in. */
export const WORKED_TURNS = 50;
/** The most touched paths a scope carries. */
const MAX_TOUCHED = 40;
/** The most worked-in paths read for the session's areas. */
const MAX_WORKED = 400;

/** A tool call's root-relative paths (`path`, `paths`); an absolute or escaping path names no folder here. */
export function callPaths(input: unknown): readonly string[] {
  if (typeof input !== 'object' || input === null) return [];
  const record = input as Readonly<Record<string, unknown>>;
  const many: unknown = record['paths'];
  const raw: readonly unknown[] = [record['path'], ...(Array.isArray(many) ? (many as readonly unknown[]) : [])];
  const out: string[] = [];
  for (const value of raw) {
    if (typeof value !== 'string' || value === '') continue;
    try {
      const clean = normalizeAreaPath(value);
      if (clean !== null) out.push(clean);
    } catch {
      // absolute, a backslash or `..`: not a folder of the project
    }
  }
  return out;
}

/** The paths a turn's tool calls named, in order (a stored turn as pg answers it, or as JSON text). */
export function turnPaths(stored: Pick<Turn, 'steps'> | string): readonly string[] {
  let turn: Partial<Pick<Turn, 'steps'>>;
  try {
    turn = typeof stored === 'string' ? (JSON.parse(stored) as Partial<Pick<Turn, 'steps'>>) : stored;
  } catch {
    return [];
  }
  return (turn.steps ?? []).flatMap((step) => (step.kind === 'tool' ? callPaths(step.call.input) : []));
}

export interface SessionPlace {
  readonly projectId: string;
  readonly focusPath: string | null;
  readonly areaId: string | null;
  /** The paths its last finished turns touched, newest turn first. */
  readonly touched: readonly string[];
  /** The paths its finished turns touched this session (its last `WORKED_TURNS`): the areas it has worked in. */
  readonly worked: readonly string[];
  /** True when the server suggested the focus (../sessions/focus.ts › `suggestFocus`), not a person. */
  readonly focusSuggested: boolean;
  /** How many finished turns it has (0: none yet). */
  readonly finishedTurns: number;
}

/** A session's focus and recently touched paths (null when the session is not visible on `db`). */
export async function sessionPlace(db: Kysely<CoreTables>, sessionId: string): Promise<SessionPlace | null> {
  const sessions = sessionsDb(db);
  const row = await sessions
    .selectFrom('agent_sessions')
    .select(['project_id', 'focus_path', 'area_id', 'focus_source'])
    .where('id', '=', sessionId)
    .executeTakeFirst()
    .catch(() => undefined);
  if (row === undefined) return null;
  const turns = await sessions
    .selectFrom('agent_turns')
    .select(['turn'])
    .where('session_id', '=', sessionId)
    .where('rewound_at', 'is', null)
    .where('status', '=', 'done')
    .orderBy('started_at', 'desc')
    .orderBy('id', 'desc')
    .limit(WORKED_TURNS)
    .execute();
  const pathsOf = (rows: typeof turns) => [...new Set(rows.flatMap((t) => turnPaths(t.turn as Turn)))];
  const touched = pathsOf(turns.slice(0, RECENT_TURNS)).slice(0, MAX_TOUCHED);
  const worked = pathsOf(turns).slice(0, MAX_WORKED);
  const count = await sessions
    .selectFrom('agent_turns')
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .where('session_id', '=', sessionId)
    .where('rewound_at', 'is', null)
    .where('status', '=', 'done')
    .executeTakeFirst();
  return {
    projectId: row.project_id,
    focusPath: row.focus_path,
    areaId: row.area_id,
    touched,
    worked,
    focusSuggested: row.focus_source === 'suggested',
    finishedTurns: Number(String(count?.n ?? 0)),
  };
}

/** The session's own area: the confirmed area its focus names (by id, else by folder), not a promoted one. */
export function ownArea(areas: readonly ScopingArea[], place: Pick<SessionPlace, 'focusPath' | 'areaId'>) {
  const byId = place.areaId === null ? undefined : areas.find((area) => area.id === place.areaId);
  const found = byId ?? (place.focusPath === null ? null : scopingAreaFor(areas, place.focusPath));
  return found === null || found.promoted ? null : found;
}

/**
 * A mutant for ./verify-areas.test.ts: no sibling areas, so a session reads every area's notes (the negative control
 * of the exclusion). Never set by the app.
 */
let siblingsOff = false;
export function setAreaSiblingsOff(on: boolean): void {
  siblingsOff = on;
}

/** The confirmed (not promoted) areas holding any of `paths`. */
export function areasOfPaths(areas: readonly ScopingArea[], paths: readonly string[]): readonly string[] {
  const found = new Set<string>();
  for (const path of paths) {
    const area = scopingAreaFor(areas, path);
    if (area !== null && !area.promoted) found.add(area.path);
  }
  return [...found].sort();
}

/**
 * A mutant for ./verify-areas.test.ts: only the focus area counts as the session's (the areas it worked in are
 * still siblings), the negative control of the worked-areas fix. Never set by the app.
 */
let workedOff = false;
export function setAreaWorkedOff(on: boolean): void {
  workedOff = on;
}

/**
 * The area scope of a session's turns in its project (see the file header). Every confirmed area the session worked
 * in this session (paths its turns read or wrote) counts as its own, not only the focus: a tabletop session that edits
 * apps/server reads apps/server's notes (review fix 2026-11-21).
 */
export function areaScopeOf(areas: readonly ScopingArea[], place: SessionPlace): AreaScope {
  const own = ownArea(areas, place);
  const worked = workedOff ? [] : areasOfPaths(areas, place.worked);
  return {
    projectId: place.projectId,
    area: own?.path ?? null,
    near: [...(place.focusPath === null ? [] : [place.focusPath]), ...place.touched],
    siblings: siblingsOff ? [] : siblingAreas(areas, own?.path ?? null, worked),
  };
}

/** A session's area scope read from `db`: its place, and its project's confirmed areas. */
export async function sessionAreaScope(
  db: Kysely<CoreTables>,
  sessionId: string,
): Promise<{ readonly scope: AreaScope; readonly place: SessionPlace; readonly areas: readonly ScopingArea[] } | null> {
  const place = await sessionPlace(db, sessionId);
  if (place === null) return null;
  const areas = await confirmedAreasOf(db, place.projectId);
  return { scope: areaScopeOf(areas, place), place, areas };
}

/**
 * The area scope of a run that is not one of this app's sessions (a plain `claude`, a Claude Code engine run), from
 * its working folder in the project (`focusPath`, root-relative; null: the whole project): the confirmed area holding
 * it is the run's own (`areaForPath`). Undefined when the areas cannot be read (the whole pool, as before).
 */
export async function folderAreaScope(
  db: Kysely<CoreTables>,
  projectId: string,
  focusPath: string | null,
): Promise<AreaScope | undefined> {
  try {
    const areas = await confirmedAreasOf(db, projectId);
    return areaScopeOf(areas, {
      projectId,
      focusPath,
      areaId: null,
      touched: [],
      worked: [],
      focusSuggested: false,
      finishedTurns: 0,
    });
  } catch {
    return undefined;
  }
}

/** `area` re-based from `from` to its promoted folder: `plugins/tabletop` → null, `plugins/tabletop/web` → `web`. */
export function rebase(area: string, from: string): string | null {
  return area === from ? null : area.slice(from.length + 1);
}

/**
 * Moves the notes of `area` in `parent` (its folder and anything under it, every status, pins included) to the
 * project `promoted`, re-based onto the promoted folder. Answers how many moved. Every move is a revision (the store's
 * `update`), so the history says where a note came from. The profiles of both sides are queued for a rewrite.
 */
export async function moveAreaMemories(
  deps: EngineDeps,
  parent: string,
  area: string,
  promoted: string,
  actor: RevisionActor,
): Promise<number> {
  const from: Anchor = { kind: 'project', id: parent };
  const to: Anchor = { kind: 'project', id: promoted };
  const notes = await notesAt(
    deps,
    from,
    (noteArea) => noteArea !== null && (noteArea === area || noteArea.startsWith(`${area}/`)),
  );
  for (const note of notes) {
    await deps.host.storage.update(note.id, { anchor: to, area: rebase(note.area ?? area, area) }, actor);
  }
  await queueProfiles(deps, [
    { anchor: from, area: null },
    { anchor: from, area },
    { anchor: to, area: null },
  ]);
  return notes.length;
}

/** The undo: every note of `promoted` goes back to `parent`, under `area` (a note's own sub-area kept below it). */
export async function returnAreaMemories(
  deps: EngineDeps,
  parent: string,
  area: string,
  promoted: string,
  actor: RevisionActor,
): Promise<number> {
  const from: Anchor = { kind: 'project', id: promoted };
  const to: Anchor = { kind: 'project', id: parent };
  const notes = await notesAt(deps, from, () => true);
  for (const note of notes) {
    await deps.host.storage.update(
      note.id,
      { anchor: to, area: note.area === null ? area : `${area}/${note.area}` },
      actor,
    );
  }
  await queueProfiles(deps, [
    { anchor: to, area: null },
    { anchor: to, area },
    { anchor: from, area: null },
  ]);
  return notes.length;
}

async function notesAt(deps: EngineDeps, anchor: Anchor, keep: (area: string | null) => boolean) {
  if (deps.admin === null) return [];
  const filter = await deps.host.visibility.filterFor(deps.system);
  const out: { id: string; area: string | null }[] = [];
  let after: string | undefined;
  for (;;) {
    const page = await deps.admin.list({ anchor, limit: 200, ...(after === undefined ? {} : { after }) }, filter);
    for (const memory of page.memories) if (keep(memory.area)) out.push({ id: memory.id, area: memory.area });
    if (page.next === null) return out;
    after = page.next;
  }
}

async function queueProfiles(
  deps: EngineDeps,
  parts: readonly { readonly anchor: Anchor; readonly area: string | null }[],
): Promise<void> {
  for (const { anchor, area } of parts) {
    await deps.host.jobs.enqueue(
      { kind: 'profile', anchor, ...(area === null ? {} : { area }) },
      { dedupeKey: `profile:${anchorKey(anchor)}${area === null ? '' : `#${area}`}` },
    );
  }
}
