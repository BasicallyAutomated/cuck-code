/**
 * Areas during an import or a Claude Code transfer (2026-11-21; src/api/contract/areas.ts): a monorepo stays ONE
 * project, and each sub-project is an AREA. The importer suggests them (`detectAreas` over the imported tree: the
 * workspace declarations and manifests, test fixtures as `ignored`) and saves the suggestions in the project's area
 * table for a person to confirm. Nothing is scoped by a suggestion; a row a person already confirmed or ignored is
 * never changed.
 *
 * It also places imported notes: `areaForText` finds the one area a note names, so a note about `plugins/tabletop` is
 * that area's, not the whole project's. Only on strong evidence (review fix 2026-11-21): a repo path in the area (its
 * folder or a file under it) or its scoped package name, or at least two DIFFERENT words that name it (a distinctive
 * folder name and a different bare package name). One bare word, an ambiguous or a generic mention gives no area: a
 * project-wide note is the safe default. The tag is always the area's path (a suggested area included), so confirming
 * the area later is an explicit step.
 *
 * The suggestions go through the areas store's one writer (../code/areas/detect.ts › recordSuggestions), the same
 * one "Detect again" uses: a new path is inserted, a known path is left as it is.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Kysely } from 'kysely';
import { detectAreas, type AreaSuggestion } from '@cuckcode/agent-runtime/areas';
import type { ClaudeTransferAreaView } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { recordSuggestions } from '../code/areas/detect.ts';
import { projectsDb } from '../code/projects-repo.ts';
import { planTree } from './stage.ts';

/** Files listed for the area detector at most (a manifest read each; the tree's own budget bounds an import). */
export const AREA_TREE_MAX_FILES = 250_000;
const MANIFEST_MAX_BYTES = 512 * 1024;

export interface ProjectTree {
  /** Repo-relative POSIX paths of the files the import keeps (ignore lists, excludes and other checkouts applied). */
  readonly paths: readonly string[];
  readonly truncated: boolean;
}

/** The project's files as the import sees them (no `.git`, no ignored or nested checkouts). */
export async function projectTree(dir: string, maxFiles = AREA_TREE_MAX_FILES): Promise<ProjectTree> {
  const plan = await planTree(
    dir,
    { maxFiles: Number.MAX_SAFE_INTEGER, maxBytes: Number.MAX_SAFE_INTEGER },
    true,
    maxFiles,
  );
  return {
    paths: plan.files
      .map((file) => file.relative)
      .filter((relative) => relative !== '.git' && !relative.startsWith('.git/')),
    truncated: plan.truncated,
  };
}

/** What `detectAreas` suggests for the tree at `dir`. */
export async function suggestAreas(dir: string, tree: ProjectTree): Promise<AreaSuggestion[]> {
  return detectAreas({
    paths: tree.paths,
    readFile: async (relative) => {
      const text = await readFile(path.join(dir, ...relative.split('/')), 'utf8').catch(() => null);
      return text === null ? null : text.slice(0, MANIFEST_MAX_BYTES);
    },
  });
}

/**
 * Saves the suggestions the project does not hold yet (by path) and answers every area the project now has, sorted by
 * path. A path already there keeps its row as it is: a person's confirm, ignore or rename is never undone.
 */
export async function saveAreaSuggestions(
  db: Kysely<CoreTables>,
  projectId: string,
  suggestions: readonly AreaSuggestion[],
): Promise<ClaudeTransferAreaView[]> {
  await recordSuggestions(db, projectId, suggestions, new Date());
  const pdb = projectsDb(db);
  const rows = await pdb
    .selectFrom('code_project_areas')
    .select(['path', 'name', 'kind', 'status'])
    .where('project_id', '=', projectId)
    .where('promoted_project_id', 'is', null)
    .orderBy('path')
    .execute();
  return rows.map((row) => ({ path: row.path, name: row.name, kind: row.kind, status: row.status }));
}

/** Folder names too common to say which area a note is about (`server`, `web`: every repo has them). */
const GENERIC_NAMES = new Set([
  'api',
  'app',
  'apps',
  'client',
  'common',
  'core',
  'data',
  'db',
  'docs',
  'lib',
  'libs',
  'main',
  'packages',
  'plugins',
  'server',
  'service',
  'services',
  'shared',
  'site',
  'src',
  'test',
  'tests',
  'tools',
  'types',
  'ui',
  'utils',
  'web',
  'agent',
  'i18n',
  'config',
]);

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordCount = (text: string, term: string): number =>
  (text.match(new RegExp(`(?<![A-Za-z0-9_/@.-])${escape(term)}(?![A-Za-z0-9_-])`, 'gi')) ?? []).length;

/** The terms that name an area in prose, each with its weight (a path or package name outweighs a folder name). */
function termsOf(
  area: Pick<ClaudeTransferAreaView, 'path' | 'name'>,
): { readonly term: string; readonly weight: number }[] {
  const out: { term: string; weight: number }[] = [{ term: area.path, weight: 3 }];
  // A scoped package name (`@hub/server`) is as good as the path; a bare one is a word like the folder's name.
  if (area.name !== area.path && /[@/]/.test(area.name)) out.push({ term: area.name, weight: 3 });
  const unscoped = area.name.replace(/^@[^/]+\//, '');
  const folder = area.path.split('/').pop() ?? area.path;
  for (const word of new Set([unscoped, folder])) {
    if (word.length >= 4 && !GENERIC_NAMES.has(word.toLowerCase()) && !out.some((one) => one.term === word)) {
      out.push({ term: word, weight: 1 });
    }
  }
  return out;
}

/** Repo paths a text names (`apps/server/src/x.ts`, `plugins/tabletop/README.md`). */
const PATH_TOKEN = /(?<![A-Za-z0-9_.~-])((?:[A-Za-z0-9_@][A-Za-z0-9_.@-]*\/)+[A-Za-z0-9_.@-]+)/g;

/**
 * The one area `text` is about, or null (see the header). Ignored areas never match; a promoted one is not in the
 * list. An area counts only with a path hit (a repo path inside it, or its scoped package name) or two different
 * words naming it; among those, each mention scores (path or scoped name 3, a word 1), the top score wins, and a tie
 * is no area.
 */
export function areaForText(
  text: string,
  areas: readonly Pick<ClaudeTransferAreaView, 'path' | 'name' | 'status'>[],
): string | null {
  const live = areas.filter((area) => area.status !== 'ignored');
  if (live.length === 0 || text.trim() === '') return null;
  const scores = new Map<string, number>();
  const pathHits = new Set<string>();
  const words = new Map<string, Set<string>>();
  const add = (area: string, score: number) => scores.set(area, (scores.get(area) ?? 0) + score);
  for (const match of text.matchAll(PATH_TOKEN)) {
    const token = (match[1] ?? '').replace(/^\.\//, '').replace(/[.,:;)]+$/, '');
    // The innermost area holding the path.
    const holder = live
      .filter((area) => token === area.path || token.startsWith(`${area.path}/`))
      .sort((a, b) => b.path.length - a.path.length)[0];
    if (holder !== undefined) {
      add(holder.path, 3);
      pathHits.add(holder.path);
    }
  }
  for (const area of live) {
    for (const { term, weight } of termsOf(area)) {
      if (term === area.path) continue; // counted by the path tokens
      const hits = wordCount(text, term);
      if (hits === 0) continue;
      add(area.path, hits * weight);
      if (weight > 1) pathHits.add(area.path);
      else words.set(area.path, new Set([...(words.get(area.path) ?? []), term.toLowerCase()]));
    }
  }
  const strong = (area: string) => pathHits.has(area) || (words.get(area)?.size ?? 0) >= 2;
  const ranked = [...scores].filter(([area]) => strong(area)).sort((a, b) => b[1] - a[1]);
  const top = ranked[0];
  if (top === undefined) return null;
  if (ranked[1]?.[1] === top[1]) return null;
  return top[0];
}

/** The area a folder name (`kiosk`, a `.serena/memories/<folder>`) names: one whose folder or package matches it. */
export function areaForFolderName(
  folder: string,
  areas: readonly Pick<ClaudeTransferAreaView, 'path' | 'name' | 'status'>[],
): string | null {
  const wanted = folder.toLowerCase();
  const matches = areas.filter((area) => {
    if (area.status === 'ignored') return false;
    const last = (area.path.split('/').pop() ?? '').toLowerCase();
    const unscoped = area.name.replace(/^@[^/]+\//, '').toLowerCase();
    return last === wanted || unscoped === wanted;
  });
  return matches.length === 1 ? (matches[0]?.path ?? null) : null;
}

/** The area holding a repo-relative folder (`plugins/tabletop/web` → `plugins/tabletop`), else the folder itself. */
export function areaHolding(folder: string, areas: readonly Pick<ClaudeTransferAreaView, 'path' | 'status'>[]): string {
  const holder = areas
    .filter((area) => area.status !== 'ignored' && (folder === area.path || folder.startsWith(`${area.path}/`)))
    .sort((a, b) => b.path.length - a.path.length)[0];
  return holder?.path ?? folder;
}
