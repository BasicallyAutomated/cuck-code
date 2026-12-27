/**
 * Detecting a project's areas from its folder (`detectAreas`, packages/agent-runtime/src/areas): a bounded walk of the
 * project's folder that lists only what detection reads (workspace files, manifests and READMEs), never a file's text
 * but those few small manifests. Hidden folders (`.git`, `.claude/worktrees`) and dependency or build folders are never
 * entered, and a folder holding its own `.git` (a nested checkout or a linked worktree) is a repository of its own.
 *
 * New folders arrive as suggestions (or `ignored` for a test fixture); a folder already listed keeps what a person
 * decided (its status, its name), so detecting again never undoes a confirmation.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Kysely } from 'kysely';
import { detectAreas, type AreaSuggestion } from '@cuckcode/agent-runtime/areas';
import type { CoreTables } from '../../../core/db/database.ts';
import { projectsDb } from '../projects-repo.ts';
import { areaRowsOf } from './repo.ts';

/** How deep the walk looks (a workspace package sits 1–3 folders down; a nested crate a little deeper). */
const MAX_DEPTH = 6;
/** The most folders one walk visits: a huge tree gets the areas found within it, never an unbounded walk. */
const MAX_DIRS = 20_000;
/** A manifest larger than this is not read (its name falls back to the folder's). */
const MAX_MANIFEST_BYTES = 256 * 1024;
const SKIPPED = new Set(['node_modules', 'bower_components', 'vendor', 'target', 'dist', 'build', 'out', 'coverage']);
const WANTED = /^(package\.json|cargo\.toml|pyproject\.toml|go\.mod|pnpm-workspace\.yaml|readme(\..*)?)$/i;

/** The root-relative paths of the files detection reads, under `dir`. */
export async function detectionFiles(dir: string): Promise<readonly string[]> {
  const out: string[] = [];
  const queue: { rel: string; depth: number }[] = [{ rel: '', depth: 0 }];
  let visited = 0;
  while (queue.length > 0 && visited < MAX_DIRS) {
    const next = queue.shift();
    if (next === undefined) break;
    visited += 1;
    const entries = await readdir(path.join(dir, next.rel), { withFileTypes: true }).catch(() => []);
    // A folder with its own repository (nested checkout, linked worktree) belongs to that repository, not this one.
    if (next.rel !== '' && entries.some((entry) => entry.name === '.git')) continue;
    for (const entry of entries) {
      const rel = next.rel === '' ? entry.name : `${next.rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') || SKIPPED.has(entry.name) || next.depth >= MAX_DEPTH) continue;
        queue.push({ rel, depth: next.depth + 1 });
      } else if (entry.isFile() && WANTED.test(entry.name)) {
        out.push(rel);
      }
    }
  }
  return out.sort();
}

/** What `detectAreas` suggests for the folder `dir`. */
export async function suggestAreas(dir: string): Promise<readonly AreaSuggestion[]> {
  const paths = await detectionFiles(dir);
  return detectAreas({
    paths,
    async readFile(rel) {
      const file = path.join(dir, ...rel.split('/'));
      const info = await stat(file).catch(() => null);
      if (info === null || !info.isFile() || info.size > MAX_MANIFEST_BYTES) return null;
      return readFile(file, 'utf8').catch(() => null);
    },
  });
}

/** Records new suggestions for the project (existing paths keep what a person decided); answers how many were new. */
export async function recordSuggestions(
  db: Kysely<CoreTables>,
  projectId: string,
  suggestions: readonly AreaSuggestion[],
  now: Date,
): Promise<number> {
  const known = new Set((await areaRowsOf(db, projectId)).map((row) => row.path));
  let added = 0;
  for (const suggestion of suggestions) {
    if (known.has(suggestion.path)) continue;
    await projectsDb(db)
      .insertInto('code_project_areas')
      .values({
        project_id: projectId,
        path: suggestion.path,
        name: suggestion.name.slice(0, 200),
        kind: suggestion.kind,
        status: suggestion.status,
        source: suggestion.source,
        promoted_project_id: null,
        created_at: now,
      })
      .onConflict((conflict) => conflict.columns(['project_id', 'path']).doNothing())
      .execute();
    known.add(suggestion.path);
    added += 1;
  }
  return added;
}
