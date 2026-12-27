/**
 * Where a workspace package's import lands inside the desktop app's engine tree (docs/architecture/local-mode.md ›
 * The release bundle). The server imports five workspace packages by name (`@cuckcode/ui`, `agent-runtime`,
 * `memory`, `model-routing`, `tool-host`); the server image links them into node_modules, but the bundle cannot:
 * Tauri copies resources without symlinks, and Node refuses to strip types from a `.ts` file under node_modules.
 * So the tree keeps them at `packages/<name>/` and ./boot.ts resolves their specifiers through this map, built from
 * each package's own `exports` (scripts/native/engine/tree.ts).
 *
 * Pure: no I/O. Paths are relative to the engine tree's root.
 */

/** Package name → its `exports` subpaths (`.`, `./tools`, `./internal/*`) → file, relative to the tree root. */
export type WorkspaceMap = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** The file a specifier names, or `null` when it is not a workspace package (or names no export). */
export function workspaceTarget(specifier: string, map: WorkspaceMap): string | null {
  for (const [name, exports] of Object.entries(map)) {
    let subpath: string;
    if (specifier === name) subpath = '.';
    else if (specifier.startsWith(`${name}/`)) subpath = `./${specifier.slice(name.length + 1)}`;
    else continue;
    const exact = exports[subpath];
    if (exact !== undefined) return exact;
    for (const [key, value] of Object.entries(exports)) {
      if (!key.endsWith('/*')) continue;
      const prefix = key.slice(0, -1);
      if (subpath.startsWith(prefix) && subpath.length > prefix.length && !subpath.includes('..')) {
        return value.replace('*', subpath.slice(prefix.length));
      }
    }
    return null;
  }
  return null;
}

/** A package's `exports` field as the map's entry: string targets only, prefixed with the package's folder. */
export function exportsEntry(folder: string, exports: unknown): Record<string, string> {
  const entry: Record<string, string> = {};
  const add = (subpath: string, target: unknown): void => {
    const file = typeof target === 'string' ? target : conditionTarget(target);
    if (file !== null) entry[subpath] = `${folder}/${file.replace(/^\.\//, '')}`;
  };
  if (typeof exports === 'string') add('.', exports);
  else if (exports !== null && typeof exports === 'object') {
    for (const [subpath, target] of Object.entries(exports)) add(subpath, target);
  }
  return entry;
}

/** `{ import, default }` conditions: the one Node's ESM loader would take. */
function conditionTarget(target: unknown): string | null {
  if (target === null || typeof target !== 'object') return null;
  const record = target as Record<string, unknown>;
  for (const condition of ['node', 'import', 'default']) {
    const value = record[condition];
    if (typeof value === 'string') return value;
  }
  return null;
}
