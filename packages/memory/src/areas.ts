/**
 * Project areas in retrieval and in the fixed block (docs/design/DESIGN.md § Shared memory › Areas). A monorepo is ONE
 * project; each sub-project (`plugins/tabletop`, `apps/server`) is an AREA of it, and a project note may name the area
 * it is about (`Memory.area`). A session has a focus folder, and the confirmed area holding it is the session's own.
 * The host tells retrieval what it knows as an `AreaScope`, and this file decides, per note:
 *
 *  - `exclude`: the note's area is (or lies under) a SIBLING area, another confirmed area the session is not in (not
 *    its focus area, and none it has worked in this session). A tabletop session that never touched apps/server
 *    does not read apps/server's notes, and a promoted area's leftovers never reach its old parent;
 *  - `near`: the note's area holds the focus folder or a path the session touched recently, or lies under the
 *    session's own area. It ranks up (`AREA_BOOST`);
 *  - `neutral`: everything else, as before areas existed. That covers an area-null note, a note of another
 *    project, a person, organisation or machine note, and a note whose area is no confirmed area (`docs`).
 *
 * Context, never access: an excluded note stays readable (Settings › AI memory, `recall_memory` with no scope). Pure:
 * no I/O, paths compared segment by segment (`plugins/tab` does not hold `plugins/table`).
 */
import type { Anchor, Memory } from './types.ts';

/** What the host knows about a session's place in its project, for one project anchor. */
export interface AreaScope {
  /** The project the scope speaks for (`Anchor.id` of kind `project`); notes of any other anchor are neutral. */
  readonly projectId: string;
  /** The confirmed area holding the session's focus; null when the session works on the whole project. */
  readonly area: string | null;
  /** Folders that rank a note up: the focus folder and the paths the session touched recently (root-relative). */
  readonly near: readonly string[];
  /**
   * Areas whose notes are left out: the other confirmed areas when the session has an area of its own, and every
   * area promoted to its own project (always). Never the session's own area, an area it has worked in this session,
   * or one holding or held by either.
   */
  readonly siblings: readonly string[];
}

export type AreaVerdict = 'exclude' | 'near' | 'neutral';

/** How much a `near` note gains in the ranking's 0..1 score. */
export const AREA_BOOST = 0.2;

/** True when `path` is `folder` or lies under it, compared segment by segment. */
export function holds(folder: string, path: string): boolean {
  return path === folder || path.startsWith(`${folder}/`);
}

/** Two folders on one line of descent (either holds the other). */
export function related(a: string, b: string): boolean {
  return holds(a, b) || holds(b, a);
}

/** The verdict for one note (see the file header). */
export function areaVerdict(memory: Pick<Memory, 'anchor' | 'area'>, scope: AreaScope | undefined): AreaVerdict {
  if (scope === undefined) return 'neutral';
  const area = memory.area;
  if (area === null || memory.anchor.kind !== 'project' || memory.anchor.id !== scope.projectId) return 'neutral';
  const own = scope.area;
  if (scope.siblings.some((sibling) => holds(sibling, area) && (own === null || !related(own, area)))) {
    return 'exclude';
  }
  if (own !== null && holds(own, area)) return 'near';
  if (scope.near.some((path) => holds(area, path))) return 'near';
  return 'neutral';
}

/**
 * The siblings for a session (the host's helper): the confirmed areas not on the line of descent of the session's own
 * area or of any area it has worked in this session (`worked`: the confirmed, not promoted, areas its turns' paths
 * are in), when it has an area, plus every promoted area. `areas` are the project's confirmed areas with their
 * promoted mark.
 */
export function siblingAreas(
  areas: readonly { readonly path: string; readonly promoted: boolean }[],
  own: string | null,
  worked: readonly string[] = [],
): readonly string[] {
  const mine = own === null ? [] : [own, ...worked];
  const onLine = (path: string): boolean => mine.some((area) => related(path, area));
  return areas
    .filter((area) => !onLine(area.path) && (area.promoted || own !== null))
    .map((area) => area.path)
    .sort();
}

/** The root-relative paths a note's text names (`plugins/tabletop/src/dice.ts`, `./apps/web`), at most 50. */
export function pathsInText(text: string): readonly string[] {
  const out = new Set<string>();
  for (const match of text.matchAll(/(?:^|[\s`'"([])(?:\.\/)?([\w@.-]+(?:\/[\w@.-]+)+)\/?/g)) {
    const path = match[1];
    if (path === undefined || path.split('/').some((part) => part === '..' || part === '.')) continue;
    out.add(path);
    if (out.size >= 50) break;
  }
  return [...out];
}

/** True when `text` names `area` or a path inside it (the note's own evidence for that area). */
export function textNamesArea(text: string, area: string): boolean {
  return pathsInText(text).some((path) => holds(area, path));
}

/**
 * Where one (project, area) profile is kept: the project's own anchor for the whole project (null), else the project
 * anchor with the area after a `#` in its id (`<projectId>#plugins/tabletop`). A profile store keys by the anchor, so no
 * store changes; nothing but profiles is ever written under such an id.
 */
export function profileAnchorFor(project: Anchor, area: string | null): Anchor {
  return area === null ? project : { kind: project.kind, id: `${project.id}#${area}` };
}

/**
 * The notes a (project, area) profile is written from: the whole project's own notes (area null) for the root; for an
 * area, those plus the notes of the area itself (its folder or anything under or above it).
 */
export function inAreaProfile(memory: Pick<Memory, 'area'>, area: string | null): boolean {
  if (memory.area === null) return true;
  return area !== null && related(area, memory.area);
}

/**
 * Where a note learned from paths belongs: the one area the evidence's touched paths are in; when they span several,
 * the session's own area if it is one of them, else the whole project (null); when none is in an area, the session's
 * own area. `areaOf` is the host's `areaForPath` (confirmed areas only).
 */
export function areaFromEvidence(
  touched: readonly string[],
  own: string | null,
  areaOf: (path: string) => string | null,
): string | null {
  const found = [...new Set(touched.map(areaOf).filter((area): area is string => area !== null))];
  if (found.length === 0) return own;
  if (found.length === 1) return found[0] ?? null;
  return own !== null && found.includes(own) ? own : null;
}
