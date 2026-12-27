/**
 * check-local-frontend (L.11, strip step 5): the frontend groups removed for good stay removed. Each group's recipe is
 * `REMOVED_GROUPS` in config/capabilities.ts; this check reads it, the sibling of check-local-imports (the server half):
 *
 *  1. no kept frontend file imports a removed path. Kept files are every source file under src/ and packages/cli/src
 *     (proof files are not scanned: tests, test support, `verify-*` harnesses, `testing/` folders). A removed path is
 *     each recipe's `paths` and its catalog modules in every locale (`copy`: src/copy/<locale>/<stem>.ts);
 *  2. no removed path comes back;
 *  3. the recipes are independent: no path of one recipe lies inside another's, and `importersOf` names, for any tree,
 *     the files outside a group that import it (the test runs it on the tree before the strip).
 *
 * Usage: node scripts/check-local-frontend.ts   (exit 1 and one line per finding when it fails)
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { REMOVED_GROUPS, type RemovedGroupId } from '../config/capabilities.ts';
import { isProofFile, resolveSpecifier, specifiersOf } from './check-local-imports.ts';
import { REPO_ROOT, toPosix } from './lib/paths.ts';

/** Where kept frontend code lives. */
export const FRONTEND_ROOTS: readonly string[] = ['src', 'packages/cli/src'];

const COPY_DIR = 'src/copy';

export interface RemovedTarget {
  readonly group: RemovedGroupId;
  /** As the recipe wrote it (`src/app/orgs/`, `src/copy/* /orgs.ts` for a catalog module). */
  readonly target: string;
}

export const GROUP_IDS = Object.keys(REMOVED_GROUPS) as RemovedGroupId[];

/** Every removed path of `groups` (default: all), catalog modules expanded to `src/copy/* /<stem>.ts`. */
export function targetsOf(groups: readonly RemovedGroupId[] = GROUP_IDS): RemovedTarget[] {
  return groups.flatMap((group) => {
    const recipe: { readonly paths: readonly string[]; readonly copy: readonly string[] } = REMOVED_GROUPS[group];
    return [
      ...recipe.paths.map((target) => ({ group, target })),
      ...recipe.copy.map((stem) => ({ group, target: `${COPY_DIR}/*/${stem}.ts` })),
    ];
  });
}

const stripExtension = (file: string): string => file.replace(/\.(?:[cm]?[jt]sx?)$/, '');
const escape = (text: string): string => text.replace(/[.+?^${}()|[\]\\]/g, '\\$&');

/** The regular expression a resolved specifier (no extension) or a file path (no extension) must match. */
function patternOf(target: string): RegExp {
  const folder = target.endsWith('/');
  const base = folder ? target.slice(0, -1) : stripExtension(target);
  const body = escape(base).replaceAll('*', '[^/]+');
  return new RegExp(folder ? `^${body}(?:/.*)?$` : `^${body}$`);
}

/** Whether `file` (repo-relative, posix, with or without its extension) is `target` or inside it. */
export function isInside(file: string, target: string): boolean {
  return patternOf(target).test(stripExtension(file));
}

export interface FrontendViolation {
  readonly file: string;
  readonly specifier: string;
  readonly group: RemovedGroupId;
  readonly target: string;
}

/** The imports in one kept file that reach a removed path of `targets`. */
export function frontendViolationsIn(
  file: string,
  source: string,
  targets: readonly RemovedTarget[] = targetsOf(),
): FrontendViolation[] {
  const found: FrontendViolation[] = [];
  for (const specifier of specifiersOf(source)) {
    const resolved = resolveSpecifier(file, specifier);
    if (resolved === null) continue;
    const hit = targets.find((candidate) => isInside(resolved, candidate.target));
    if (hit !== undefined) found.push({ file, specifier, group: hit.group, target: hit.target });
  }
  return found;
}

function walk(root: string, relDir: string, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(path.join(root, relDir), { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name === 'node_modules') continue;
    const rel = `${relDir}/${entry.name}`;
    if (entry.isDirectory()) walk(root, rel, out);
    else if (/\.tsx?$/.test(entry.name)) out.push(toPosix(rel));
  }
}

/** Every .ts/.tsx file under the frontend roots of `root` (proof files included). */
export function frontendFiles(root: string = REPO_ROOT): string[] {
  const files: string[] = [];
  for (const dir of FRONTEND_ROOTS) walk(root, dir, files);
  return files;
}

export interface FrontendReport {
  readonly violations: readonly FrontendViolation[];
  /** Kept frontend files scanned. */
  readonly scanned: number;
  /** Removed paths that exist again (a folder of theirs holding any file, or a source file of theirs). */
  readonly returned: readonly { readonly group: RemovedGroupId; readonly target: string; readonly file: string }[];
}

/** Whether `full` is a folder holding at least one file at any depth (git keeps no empty folder, so one never counts). */
function holdsAFile(full: string): boolean {
  let entries;
  try {
    if (!statSync(full).isDirectory()) return false;
    entries = readdirSync(full, { withFileTypes: true });
  } catch {
    return false;
  }
  return entries.some((entry) => entry.isFile() || (entry.isDirectory() && holdsAFile(path.join(full, entry.name))));
}

/** Runs the check over a tree laid out like this repository. */
export function checkFrontend(root: string = REPO_ROOT, groups: readonly RemovedGroupId[] = GROUP_IDS): FrontendReport {
  const targets = targetsOf(groups);
  const files = frontendFiles(root);
  const scanned = files.filter((file) => !isProofFile(file));
  const violations = scanned.flatMap((file) =>
    frontendViolationsIn(file, readFileSync(path.join(root, file), 'utf8'), targets),
  );
  const returned = targets.flatMap((target) => {
    const folder = target.target.endsWith('/') ? target.target.slice(0, -1) : null;
    if (folder !== null && !folder.includes('*') && holdsAFile(path.join(root, folder))) {
      return [{ group: target.group, target: target.target, file: folder }];
    }
    return files
      .filter((file) => isInside(file, target.target))
      .slice(0, 1)
      .map((file) => ({ group: target.group, target: target.target, file }));
  });
  return { violations, scanned: scanned.length, returned };
}

/** Pairs of recipes where a path of one lies inside a path of the other (the recipes must be disjoint). */
export function overlaps(): string[] {
  const all = targetsOf();
  const found: string[] = [];
  for (const a of all) {
    for (const b of all) {
      if (a.group === b.group) continue;
      const probe = a.target.endsWith('/') ? `${a.target}x.ts` : a.target;
      if (isInside(probe.replaceAll('*', 'en'), b.target))
        found.push(`${a.group}:${a.target} inside ${b.group}:${b.target}`);
    }
  }
  return found;
}

/**
 * The files of `root` outside `group` that import one of its paths (proof files left out), each with the group it
 * belongs to (null: a kept file). Applying the recipe alone edits exactly these.
 */
export function importersOf(
  group: RemovedGroupId,
  root: string,
): { readonly file: string; readonly owner: RemovedGroupId | null }[] {
  const mine = targetsOf([group]);
  const others = targetsOf(GROUP_IDS.filter((id) => id !== group));
  return frontendFiles(root)
    .filter((file) => !isProofFile(file) && !mine.some((target) => isInside(file, target.target)))
    .filter((file) => frontendViolationsIn(file, readFileSync(path.join(root, file), 'utf8'), mine).length > 0)
    .map((file) => ({ file, owner: others.find((target) => isInside(file, target.target))?.group ?? null }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const report = checkFrontend();
  for (const v of report.violations) {
    console.error(
      `${v.file}: imports '${v.specifier}', removed with ${v.group} (${v.target}; REMOVED_GROUPS.${v.group})`,
    );
  }
  for (const r of report.returned) console.error(`${r.file}: ${r.group}'s ${r.target} is back (L.11)`);
  for (const o of overlaps()) console.error(`config/capabilities.ts: recipes overlap: ${o}`);
  const failed = report.violations.length + report.returned.length + overlaps().length;
  if (failed > 0) process.exit(1);
  console.log(
    `check-local-frontend: ok (${String(report.scanned)} kept frontend files, ${String(GROUP_IDS.length)} groups removed, none imported, none back)`,
  );
}
