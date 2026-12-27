/**
 * "Kept fresh" (A2.26): when commits have changed a module a lot since `/init` last ran, its brief is stale. At apply
 * time the manifest keeps each module's files and sizes; the check compares the repo map now against them and names
 * every module where at least `threshold` of its files were added, removed or changed size. A stale module is shown
 * on the Knowledge tab, and `/init --refresh` re-proposes the documents that changed.
 */
import type { RepoIndex } from '../repo-map/types.ts';
import type { ModuleSnapshot } from './knowledge-store.ts';

export const STALE_THRESHOLD = 0.3;
/** A module this small is not judged (one edit of a two-file module is not "a lot"). */
export const STALE_MIN_FILES = 4;

export function moduleSnapshots(index: RepoIndex): Record<string, ModuleSnapshot> {
  const out: Record<string, Record<string, number>> = {};
  for (const file of index.files) (out[file.module] ??= {})[file.path] = file.size;
  return Object.fromEntries(Object.entries(out).map(([module, files]) => [module, { files }]));
}

export interface StaleModule {
  readonly module: string;
  /** Files added, removed or changed in size since the snapshot. */
  readonly changed: number;
  readonly total: number;
}

export function staleModules(
  previous: Readonly<Record<string, ModuleSnapshot>>,
  current: Readonly<Record<string, ModuleSnapshot>>,
  threshold = STALE_THRESHOLD,
): readonly StaleModule[] {
  const out: StaleModule[] = [];
  for (const [module, before] of Object.entries(previous)) {
    const now = current[module]?.files ?? {};
    const paths = new Set([...Object.keys(before.files), ...Object.keys(now)]);
    if (paths.size < STALE_MIN_FILES) continue;
    let changed = 0;
    for (const path of paths) if (before.files[path] !== now[path]) changed += 1;
    if (changed / paths.size >= threshold) out.push({ module, changed, total: paths.size });
  }
  return out.sort((a, b) => b.changed / b.total - a.changed / a.total || a.module.localeCompare(b.module));
}
